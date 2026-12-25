'use strict';

/**
 * 실명 AI 전송 (Settings real_name_ai, default off): with it off the payloads sent to the AI
 * hold aliases, no school names and no counseling text; the app still gets real names back.
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const LMS = require('../src/01_Service.js');
const { createMemoryStore } = require('./memory-store.js');
const { runAgentTurn } = require('../lib/agent.js');
const { buildMonthlyAiSections } = require('../lib/monthly-ai.js');
const { createAliasBook, createStreamDealiaser, COUNSELING_OMITTED } = require('../lib/ai-alias.js');

const NAME = '박서준';
const OTHER = '최민아';
const SCHOOL = '한빛중학교';
const COUNSEL_TITLE = '진로 고민 상담';
const COUNSEL_TEXT = '아버지 사업 문제로 집중이 어렵다고 함';
const NOTE = '박서준 학생이 한빛중학교 시험 때문에 불안해함';
const SECRETS = [NAME, '서준', OTHER, SCHOOL, COUNSEL_TITLE, COUNSEL_TEXT];

function setup() {
  const store = createMemoryStore();
  const api = LMS.createService(store);
  const cls = api.createClass({ class_name: '중2 A반', grade: '중2', status: '운영' });
  const park = api.createStudent({ name: NAME, grade: '중2', school: SCHOOL, status: '재원', memo: `${NAME} 부모님 연락처 변경`, class_id: cls.class_id });
  const choi = api.createStudent({ name: OTHER, grade: '중2', school: SCHOOL, status: '재원', class_id: cls.class_id });
  api.saveLesson({
    lesson_date: '2026-09-05', student_id: park.student_id, class_id: cls.class_id,
    attendance: '출석', test_status: '실시', test_score: 80, test_max_score: 100, special_note: NOTE
  });
  api.saveCounselingNote({
    student_id: park.student_id, kind: '학부모', counsel_date: '2026-09-10', title: COUNSEL_TITLE, content: COUNSEL_TEXT
  });
  const run = async (fn) => fn(api);
  return { api, park, choi, run, cls, store };
}

const FOLLOW = '아버지께 재통화 약속';
const PHONES = ['010-1234-5678', '01098765432', '010-2222-3333', '02-555-0199'];
const NEW_PHONE = '010-7777-8888';

/** setup() plus what must not reach the AI by any path: a counseling follow-up task and phone numbers. */
function sensitiveSetup() {
  const made = setup();
  const { api, park } = made;
  api.updateStudent({ ...api.getStudent(park.student_id), parent_phone: PHONES[0], student_phone: PHONES[1], memo: `어머니 ${PHONES[2]}, 집 ${PHONES[3]}` });
  const note = api.getCounselingNotes(park.student_id)[0];
  api.saveCounselingNote({ ...note, follow_up_date: '2026-09-20', follow_up_title: FOLLOW });
  const task = api.getDayAgenda('2026-09-20').items.find((i) => i.source === 'counseling');
  assert.ok(task && task.title === FOLLOW, 'the note made a follow-up task');
  return { ...made, note: api.getCounselingNotes(park.student_id)[0], task };
}

const digits = (text) => String(text).replace(/[^0-9]/g, '');
/** Secrets of sensitiveSetup found in a text: names, counseling text, the follow-up title, any phone number. */
function leaksAll(text) {
  const numbers = digits(text);
  return leaks(text).concat([FOLLOW].filter((x) => text.includes(x)), PHONES.concat(NEW_PHONE).filter((p) => numbers.includes(digits(p))));
}

/** Fake provider like tests/agent.test.js: scripted replies, records everything the model is given. */
function scriptedProvider(script) {
  const turns = [];
  const results = [];
  let sent = 0;
  const provider = (turn) => {
    turns.push(turn);
    return {
      async send(timeoutMs, { onText } = {}) {
        const entry = script[sent++];
        if (!entry) throw new Error('unexpected extra AI call');
        const { pieces, ...rest } = entry;
        const out = { text: '', toolCalls: [], model: 'fake-model', ...rest };
        if (onText) (pieces || (out.text ? [out.text] : [])).forEach((p) => onText(p));
        return out;
      },
      addToolResults(batch) { results.push(batch); }
    };
  };
  return { provider, turns, results };
}
const call = (id, name, args) => ({ id, name, args });

/** Everything the model was given in a scripted turn: system, history, message and tool results. */
const outbound = (ai) => JSON.stringify({ turns: ai.turns, results: ai.results });

function leaks(text) {
  return SECRETS.filter((s) => text.includes(s));
}

describe('real_name_ai setting', () => {
  it('is off by default, saves only on/off and records when it was turned on', () => {
    const { api } = setup();
    assert.equal(api.getSettings().real_name_ai, 'off');
    assert.equal(LMS.realNameAiOn(api.getSettings()), false);
    assert.equal(api.saveSettings({ academy_name: 'X' }).real_name_ai, 'off');
    const on = api.saveSettings({ real_name_ai: 'on' });
    assert.equal(on.real_name_ai, 'on');
    assert.ok(on.real_name_ai_at);
    const at = on.real_name_ai_at;
    assert.equal(api.saveSettings({ real_name_ai: 'on', real_name_ai_at: 'forged' }).real_name_ai_at, at);
    assert.equal(api.saveSettings({ contact: '010' }).real_name_ai_at, at);
    const off = api.saveSettings({ real_name_ai: '' });
    assert.equal(off.real_name_ai, 'off');
    assert.equal(off.real_name_ai_at, '');
    assert.equal(api.saveSettings({ real_name_ai: 'yes' }).real_name_ai, 'off');
  });
});

describe('alias book', () => {
  it('uses the S1… aliases of the class plan AI, keeps homonyms apart and reverses answers', () => {
    const book = createAliasBook([
      { student_id: 'STU-2', name: '김민수', school: '가나중' },
      { student_id: 'STU-1', name: '김민수', school: '다라중' },
      { student_id: 'STU-3', name: '이하나', school: '가나중' }
    ]);
    assert.equal(book.refOf('STU-1'), LMS.studentAlias(0));
    assert.equal(book.refOf('STU-2'), 'S2');
    assert.deepEqual(
      book.aliasDeep({ rows: [{ student_id: 'STU-1', name: '김민수', school: '다라중' }, { student_id: 'STU-2', name: '김민수' }] }),
      { rows: [{ student_id: 'STU-1', name: 'S1', school: 'SCH1' }, { student_id: 'STU-2', name: 'S2' }] }
    );
    assert.equal(book.alias('이하나와 가나중'), 'S3와 SCH2');
    assert.equal(book.alias('하나 결석'), 'S3 결석');
    assert.equal(book.dealias('S3은 SCH2 학생, S10과 STU-3은 그대로'), '이하나은 가나중 학생, S10과 STU-3은 그대로');
  });

  it('takes a given name for the student only where it stands as a word', () => {
    const book = createAliasBook([
      { student_id: 'STU-1', name: '김지수', school: '' },
      { student_id: 'STU-2', name: '박유리', school: '' },
      { student_id: 'STU-3', name: '최정수', school: '' },
      { student_id: 'STU-4', name: '이민준', school: '' },
      { student_id: 'STU-5', name: '한지원', school: '' }
    ]);
    // School-maths words keep their meaning, alone or inside a longer word.
    ['지수함수와 로그함수 단원 진도', '유리수와 순환소수 25쪽', '정수와 유리수', '지수는 3이다', '지수 단원 복습', '무리수'].forEach((t) => {
      assert.equal(book.alias(t), t);
    });
    // The full name is always replaced, also for those students.
    assert.equal(book.alias('김지수 결석, 박유리는 지각'), 'S1 결석, S2는 지각');
    // Any other given name: replaced as a word, with 이, a particle or a title after it …
    assert.equal(book.alias('민준 결석'), 'S4 결석');
    assert.equal(book.alias('민준이가 숙제를 안 함. 민준이는 내일 보충, 민준에게도 안내'), 'S4이가 숙제를 안 함. S4이는 내일 보충, S4에게도 안내');
    assert.equal(book.alias('민준아, 민준이랑 지원님(지원이)'), 'S4아, S4이랑 S5님(S5이)');
    // … and left alone inside another word.
    assert.equal(book.alias('학습지원 자료와 지원자 명단'), '학습지원 자료와 지원자 명단');
    assert.equal(book.alias('이민준 말고 박민준'), 'S4 말고 박민준');
  });

  it('dealiases streamed text even when an alias is split between deltas', () => {
    const book = createAliasBook([{ student_id: 'STU-1', name: '김민수', school: '' }]);
    const stream = createStreamDealiaser(book);
    const out = ['안녕 S', '1 학생과 [[student:STU-1|S', '1]] 그리고 S'].map((d) => stream.push(d)).join('') + stream.flush();
    assert.equal(out, '안녕 김민수 학생과 [[student:STU-1|김민수]] 그리고 S');
  });
});

describe('one school, however it is spelled', () => {
  const book = createAliasBook([
    { student_id: 'STU-1', name: '김민수', school: '한빛중학교' },
    { student_id: 'STU-2', name: '이서연', school: '한빛중' },
    { student_id: 'STU-3', name: '박지호', school: '새솔 고등학교' }
  ]);

  it('gives the spellings of one school one alias, and reads it back as the shortest spelling the students have', () => {
    assert.equal(book.alias('한빛중학교, 한빛중, 한빛 중학교, 한빛 중'), 'SCH1, SCH1, SCH1, SCH1');
    assert.equal(book.alias('새솔 고등학교와 새솔고등학교, 새솔고등'), 'SCH2와 SCH2, SCH2');
    assert.equal(book.dealias('SCH1 시험, SCH2 시험'), '한빛중 시험, 새솔 고등학교 시험');
  });

  it('takes the short form for the school only as a word of its own', () => {
    assert.equal(book.alias('새솔고등에서 온 학생, 새솔고등은 멀다, 새솔고등 2학년'), 'SCH2에서 온 학생, SCH2은 멀다, SCH2 2학년');
    assert.equal(book.alias('새솔고등어 조림, 한빛 중간고사, 새솔 고등어'), '새솔고등어 조림, 한빛 중간고사, 새솔 고등어');
    assert.equal(book.alias('옛새솔고등'), '옛새솔고등');
  });

  it('dealiasSchools leaves student aliases alone', () => {
    assert.equal(book.dealiasSchools('S1은 SCH1, S10 구하기'), 'S1은 한빛중, S10 구하기');
    assert.equal(book.dealias('S1은 SCH1'), '김민수은 한빛중');
  });
});

describe('AI assistant payload without real names', () => {
  it('sends aliases only: no names, schools or counseling text reach the model', async () => {
    const { park, run } = setup();
    const ai = scriptedProvider([
      { toolCalls: [call('c1', 'search_students', { query: 'S1' })] },
      { toolCalls: [call('c2', 'get_counseling_notes', { student_id: park.student_id }), call('c3', 'get_student_profile', { student_id: park.student_id })] },
      { text: `S1 [[student:${park.student_id}|S1]] 학생(SCH1)의 상담 기록을 확인했습니다.` }
    ]);
    const out = await runAgentTurn({ message: `${NAME} 상담 기록 보여줘 (${SCHOOL})` }, run, { provider: ai.provider });

    assert.deepEqual(leaks(outbound(ai)), [], 'payload to the AI');
    assert.match(ai.turns[0].message, /^S\d+ 상담 기록 보여줘 \(SCH1\)$/);
    // The alias in the model's query found the real student, and counseling arrives without its text.
    assert.match(ai.results[0][0].content, new RegExp(park.student_id));
    assert.ok(ai.results[1][0].content.includes(COUNSELING_OMITTED));
    assert.equal(ai.results[1][1].isError, false);

    // The teacher still sees real names, in the saved reply and the stream.
    assert.match(out.message.content, new RegExp(NAME));
    assert.match(out.message.content, new RegExp(`\\[\\[student:${park.student_id}\\|${NAME}\\]\\]`));
    assert.match(out.message.content, new RegExp(SCHOOL));
    assert.equal(out.user_message.content, `${NAME} 상담 기록 보여줘 (${SCHOOL})`);
  });

  it('puts aliases in history and turns streamed aliases back into names', async () => {
    const { api, park, run } = setup();
    const first = scriptedProvider([{ text: `${NAME} 학생을 확인했습니다.` }]);
    const a = await runAgentTurn({ message: `${NAME} 어때?` }, run, { provider: first.provider });
    const second = scriptedProvider([{ text: 'S1 학생은 잘 지냅니다.', pieces: ['S', '1 학생은 ', '잘 지냅니다.'] }]);
    const events = [];
    await runAgentTurn({ conversationId: a.conversation_id, message: '이어서' }, run, { provider: second.provider, onEvent: (e) => events.push(e) });
    assert.deepEqual(leaks(JSON.stringify(second.turns)), []);
    assert.ok(second.turns[0].history.length >= 2);
    const shown = events.filter((e) => e.type === 'text').map((e) => e.delta).join('');
    assert.equal(shown, `${NAME} 학생은 잘 지냅니다.`);
    // The conversation in the database keeps the real text.
    const conv = api.getAgentConversation(a.conversation_id);
    assert.ok(conv.messages.some((m) => m.content.includes(NAME)));
    assert.ok(park.student_id);
  });

  it('keeps names out of free text in tool results (lesson notes, other students)', async () => {
    const { park, choi, run } = setup();
    const ai = scriptedProvider([
      { toolCalls: [call('c1', 'get_student_lessons', { student_id: park.student_id }), call('c2', 'search_students', { query: '최' })] },
      { text: '확인했습니다.' }
    ]);
    await runAgentTurn({ message: '수업 기록' }, run, { provider: ai.provider });
    const sent = outbound(ai);
    assert.deepEqual(leaks(sent), []);
    assert.match(sent, /불안해함/);
    assert.ok(choi.student_id);
  });

  it('a counseling edit or delete proposed through the connector says who and when, not what the note says', async () => {
    const { handleToolCall } = require('../lib/mcp-server.js');
    const { api, park, run } = setup();
    api.saveSettings({ mcp_write_mode: 'proposal' });
    const note = api.getCounselingNotes(park.student_id)[0];
    const text = async (name, args) => {
      const res = await handleToolCall(name, args, { run, mode: 'proposal', rateLimit: 0 });
      assert.notEqual(res.isError, true, res.content[0].text);
      return res.content[0].text;
    };
    const edited = await text('update_counseling', { note_id: note.note_id, title: '새 제목', content: '새 내용' });
    const deleted = await text('delete_counseling', { note_id: note.note_id });
    const listed = await text('list_pending_proposals', {});
    for (const sent of [edited, deleted, listed]) {
      assert.deepEqual(leaks(sent), []);
      assert.match(sent, /S\d+ · 2026-09-10/);
      assert.ok(sent.includes(COUNSELING_OMITTED), sent);
    }
    // The teacher's card still quotes the note being changed.
    const cards = api.listPendingProposals().map((p) => p.calls.map((c) => c.text).join('\n')).join('\n');
    assert.ok(cards.includes(COUNSEL_TITLE), cards);
    assert.ok(cards.includes(COUNSEL_TEXT), cards);
    // With real names on, counseling text goes out as on every other path.
    api.saveSettings({ real_name_ai: 'on' });
    assert.ok((await text('list_pending_proposals', {})).includes(COUNSEL_TEXT));
  });

  it('the line of a change for the AI: its own where the tool gives one, no detail for a sensitive tool saved without one', () => {
    assert.equal(LMS.agentChangeForAi({ tool: 'create_task', label: '할 일 추가', text: '할 일 추가: 교재 주문' }), '할 일 추가: 교재 주문');
    assert.equal(LMS.agentChangeForAi({ tool: 'update_counseling', label: '상담 기록 수정', text: '비밀 내용', ai_text: 'S1 상담 기록 수정' }), 'S1 상담 기록 수정');
    // Saved before ai_text existed: the stored line quotes the note, so none of it goes out.
    for (const tool of LMS.AGENT_AI_LINE_TOOLS) {
      const line = LMS.agentChangeForAi({ tool, label: LMS.agentActions.get(tool).label, text: `${COUNSEL_TEXT} ${PHONES[0]}` });
      assert.equal(line, `${LMS.agentActions.get(tool).label} ${LMS.AI_CHANGE_OMITTED}`);
    }
    // Any other line still loses a phone number.
    assert.equal(LMS.agentChangeForAi({ tool: 'create_task', text: `할 일 추가 「${PHONES[0]}로 전화」` }), `할 일 추가 「${LMS.PHONE_OMITTED}로 전화」`);
  });

  it('sends real names and counseling text once the setting is on', async () => {
    const { api, park, run } = setup();
    api.saveSettings({ real_name_ai: 'on' });
    const ai = scriptedProvider([
      { toolCalls: [call('c1', 'get_counseling_notes', { student_id: park.student_id })] },
      { text: '확인했습니다.' }
    ]);
    await runAgentTurn({ message: `${NAME} 상담 기록` }, run, { provider: ai.provider });
    assert.equal(ai.turns[0].message, `${NAME} 상담 기록`);
    assert.ok(ai.results[0][0].content.includes(COUNSEL_TEXT));
  });
});

describe('phone numbers in text for the AI', () => {
  it('masks mobile, +82 and area-code numbers however they are written', () => {
    const P = LMS.PHONE_OMITTED;
    assert.equal(LMS.maskPhones('어머니 010-1234-5678, 아버지 01098765432'), `어머니 ${P}, 아버지 ${P}`);
    assert.equal(LMS.maskPhones('010 1234 5678 / 010.1234.5678 / 011-123-4567'), `${P} / ${P} / ${P}`);
    assert.equal(LMS.maskPhones('+82 10-1234-5678, +821012345678'), `${P}, ${P}`);
    assert.equal(LMS.maskPhones('집 02-555-0199, 학원 031-123-4567, 02)555-0199'), `집 ${P}, 학원 ${P}, ${P}`);
  });

  it('masks safe, internet and business numbers, brackets, spaced and full-width forms', () => {
    const P = LMS.PHONE_OMITTED;
    for (const phone of [
      '0507-1234-5678', '070-1234-5678', '080-123-4567', '(010) 1234-5678', '(02) 555-0199', '010 - 1234 - 5678', '010–2222–3333',
      '031 123 4567', '02 555 0199', '0212345678', '0311234567', '+82 2-555-0199', '+82 (0)10-1234-5678', '82-10-1234-5678',
      '010_1234_5678', '０１０－１２３４－５６７８', '1588-1234'
    ]) assert.equal(LMS.maskPhones(`이모-${phone} 저녁`), `이모-${P} 저녁`, phone);
  });

  it('masks the beginning of a number that a cut text ends with', () => {
    const P = LMS.PHONE_OMITTED;
    for (const cut of ['010-2222-33', '010-222', '010-4552-', '0109876', '0507-12', '031-12']) assert.equal(LMS.maskPhones(`연락처 ${cut}… → 완료`), `연락처 ${P}… → 완료`, cut);
    for (const text of ['2026-01-05…', '수업 07:30…', 'LSN_010123…']) assert.equal(LMS.maskPhones(text), text);
  });

  it('leaves dates, ids, times, scores and ranges as they are', () => {
    for (const text of [
      '1800-2000원', '1600-1800', '2025-2026', '0.0101234567', '2026.02.100 1000', 'p.032 - 041, 1200',
      '2026-09-10', '2026-09-10T01:02:03.456Z', 'STU_000001', 'TSK-0003', 'LSN_010123', '18:00-20:00',
      '쎈 010쪽~0123쪽', '1790101234567', '점수 80/100', '2026-02-1234', '0.012345678', '문제 31-123-4567번'
    ]) assert.equal(LMS.maskPhones(text), text);
  });
});

describe('counseling text and phone numbers on every AI path', () => {
  const { AGENT_TOOLS, getAgentTool } = require('../lib/agent-tools.js');
  const { outboundToolResult } = require('../lib/ai-alias.js');
  const { handleToolCall } = require('../lib/mcp-server.js');
  const connector = (run) => async (name, args) => {
    const res = await handleToolCall(name, args, { run, mode: 'proposal', rateLimit: 0 });
    assert.notEqual(res.isError, true, res.content[0].text);
    return res.content[0].text;
  };
  const cards = (api) => api.listPendingProposals().map((p) => p.calls.map((c) => c.text).join('\n')).join('\n');

  it('no read tool of either surface returns them, whichever tool the rows come through', () => {
    const { api, park, cls, note, task, store } = sensitiveSetup();
    const makeup = api.saveMakeupSession({ makeup_date: '2026-09-21', kind: '학생', student_id: park.student_id, title: `${NAME} 보강`, memo: `어머니 ${PHONES[2]}` });
    const period = api.saveExamPeriod({ title: '2학기 중간', start_date: '2026-09-21', end_date: '2026-10-10' });
    const book = createAliasBook(api.getStudents());
    const value = {
      makeup_id: makeup.makeup_id, exam_period_id: period.exam_period_id,
      student_id: park.student_id, class_id: cls.class_id, note_id: note.note_id, task_id: task.task_id,
      date: '2026-09-20', start_date: '2026-09-01', end_date: '2026-09-30', month: '2026-09', year: 2026, query: '박'
    };
    const ran = [];
    const failed = [];
    const carried = { follow: [], note: [] };
    for (const tool of AGENT_TOOLS.filter((t) => t.kind === 'read')) {
      const props = Object.keys((tool.parameters && tool.parameters.properties) || {});
      const required = (tool.parameters && tool.parameters.required) || [];
      const full = Object.fromEntries(props.filter((k) => k in value).map((k) => [k, value[k]]));
      const least = Object.fromEntries(required.filter((k) => k in value).map((k) => [k, value[k]]));
      for (const args of [full, least]) {
        let result;
        try {
          result = tool.call(api, args);
        } catch (e) {
          failed.push(tool.name);
          continue;
        }
        ran.push(tool.name);
        const raw = JSON.stringify(result);
        if (raw.includes(FOLLOW)) carried.follow.push(tool.name);
        if (raw.includes(COUNSEL_TITLE)) carried.note.push(tool.name);
        assert.deepEqual(leaksAll(JSON.stringify(outboundToolResult(result, book))), [], `${tool.name} ${JSON.stringify(args)}`);
      }
    }
    // The sweep is only worth something if the rows really came through these tools before redaction.
    for (const name of ['get_day_agenda', 'get_today_board', 'get_student_profile', 'get_counseling_notes']) {
      assert.ok(carried.follow.includes(name), `${name} carried the follow-up title`);
    }
    assert.ok(carried.note.includes('get_day_agenda'), 'the task memo quotes the note title');
    const never = [...new Set(failed)].filter((name) => !ran.includes(name));
    assert.deepEqual(never, [], 'every read tool ran');

    // The same follow-up once its day has passed is listed as overdue.
    const later = LMS.createService({ ...store, today: () => '2026-09-25' });
    const board = getAgentTool('get_today_board').call(later, { date: '2026-09-25' });
    assert.equal(board.overdue_tasks[0].title, FOLLOW);
    assert.deepEqual(leaksAll(JSON.stringify(outboundToolResult(board, book))), []);
  });

  it('a stored text that is cut to 40 characters or to a preview does not end with part of a number', async () => {
    const { api, park, cls, run } = sensitiveSetup();
    api.saveSettings({ mcp_write_mode: 'proposal' });
    const send = connector(run);
    // Every place the cut can fall inside the number.
    for (let pad = 26; pad <= 40; pad++) {
      api.updateStudent({ ...api.getStudent(park.student_id), memo: '가'.repeat(pad) + ' 010-2222-3333 저녁 통화' });
      const sent = JSON.parse(await send('update_student', { student_id: park.student_id, memo: '새 메모' })).change;
      assert.match(sent, /가가가/);
      assert.doesNotMatch(sent, /010|2222/, sent);
      const lesson = api.saveLesson({ lesson_date: '2026-09-07', student_id: park.student_id, class_id: cls.class_id, attendance: '출석', special_note: '나'.repeat(pad) + ' 010-2222-3333 통화' });
      const edited = JSON.parse(await send('update_lesson', { lesson_id: lesson.lesson_id, special_note: '통화 완료' })).change;
      assert.doesNotMatch(edited, /010|2222/, edited);
    }
    for (let pad = 66; pad <= 80; pad++) {
      api.saveMonthlyReport({ student_id: park.student_id, year: 2026, month: 9, report_text: '다'.repeat(pad) + '010-2222-3333 문의', status: '임시' });
      const board = await send('get_monthly_report_board', { month: '2026-09' });
      assert.match(board, /다다다/);
      assert.doesNotMatch(board, /다010|2222/, board);
    }
  });

  it('refuses a change that would save a placeholder over the text it stands for', async () => {
    const { api, park, note, run } = sensitiveSetup();
    api.saveSettings({ mcp_write_mode: 'proposal' });
    const refused = async (name, args) => {
      const res = await handleToolCall(name, args, { run, mode: 'proposal', rateLimit: 0 });
      assert.equal(res.isError, true, name);
      assert.match(res.content[0].text, /강사가 앱에서 직접/);
    };
    await refused('update_student', { student_id: park.student_id, memo: `어머니 ${LMS.PHONE_OMITTED}, 알레르기 있음` });
    await refused('update_student', { student_id: park.student_id, parent_phone: '전화번호 생략' });
    await refused('update_counseling', { note_id: note.note_id, content: `${COUNSELING_OMITTED} 추가 내용` });
    const ai = scriptedProvider([
      { toolCalls: [call('c1', 'create_counseling', { student_id: park.student_id, kind: '학생', counsel_date: '2026-09-12', content: COUNSELING_OMITTED })] },
      { text: '못 했습니다.' }
    ]);
    const out = await runAgentTurn({ message: '상담 추가' }, run, { provider: ai.provider });
    assert.equal(ai.results[0][0].isError, true);
    assert.equal(out.message.proposal, null);
    assert.deepEqual(api.listPendingProposals(), []);
  });

  it('an error of the connector names no one', async () => {
    const { api, park, run } = sensitiveSetup();
    api.saveSettings({ mcp_write_mode: 'proposal' });
    api.updateStudent({ ...api.getStudent(park.student_id), status: '퇴원' });
    const fail = () => handleToolCall('archive_student', { student_id: park.student_id }, { run, mode: 'proposal', rateLimit: 0 });
    const res = await fail();
    assert.equal(res.isError, true);
    assert.match(res.content[0].text, /^S1 /);
    assert.deepEqual(leaksAll(res.content[0].text), []);
    api.saveSettings({ real_name_ai: 'on' });
    assert.ok((await fail()).content[0].text.includes(NAME));
  });

  it('the AI cannot find a student by phone number, the teacher can', async () => {
    const { api, park, run } = sensitiveSetup();
    const send = connector(run);
    const found = async (query) => JSON.parse(await send('search_students', { query }));
    const byPhone = await found('5678');
    assert.equal(byPhone.count, 0);
    assert.match(byPhone.note, /전화번호로는 찾지 않습니다/);
    assert.equal((await found(NAME)).count, 1);
    assert.equal((await found(NAME)).note, undefined);
    assert.equal((await found('SCH1')).count, 2);
    assert.deepEqual(api.getStudentList({ query: '5678' }).map((s) => s.student_id), [park.student_id]);
    api.saveSettings({ real_name_ai: 'on' });
    assert.equal((await found('5678')).count, 1);
  });

  it('the same change twice, and deleting a note with a follow-up, say no more than the first', async () => {
    const { api, note, task, run } = sensitiveSetup();
    api.saveSettings({ mcp_write_mode: 'proposal' });
    const deleted = await connector(run)('delete_counseling', { note_id: note.note_id });
    assert.deepEqual(leaksAll(deleted), [], deleted);
    assert.match(deleted, /후속 할 일\(2026-09-20\) 취소/);
    const again = { task_id: task.task_id, status: '완료' };
    const ai = scriptedProvider([
      { toolCalls: [call('c1', 'update_task_status', again), call('c2', 'update_task_status', again)] },
      { text: '승인해 주세요.' }
    ]);
    await runAgentTurn({ message: '완료' }, run, { provider: ai.provider });
    assert.match(ai.results[0][1].content, /이미 승인 대기/);
    assert.deepEqual(leaksAll(outbound(ai)), []);
  });

  it('a message the teacher types is sent as typed even when it starts like a connector turn', async () => {
    const { run } = sensitiveSetup();
    const typed = `${LMS.MCP_MESSAGE_PREFIX} 연결이 뭐야?`;
    const first = scriptedProvider([{ text: '설명입니다.' }]);
    const a = await runAgentTurn({ message: typed }, run, { provider: first.provider });
    const second = scriptedProvider([{ text: '네.' }]);
    await runAgentTurn({ conversationId: a.conversation_id, message: '이어서' }, run, { provider: second.provider });
    assert.equal(second.turns[0].history[0].content, typed);
  });

  it('keeps what is not counseling text: a task the teacher made, and the day, kind and state of a follow-up', () => {
    const { api, park } = sensitiveSetup();
    api.saveTask({ due_date: '2026-09-20', kind: 'counsel_parent', title: '학부모 면담 자료 준비', student_id: park.student_id });
    const book = createAliasBook(api.getStudents());
    const agenda = outboundToolResult(getAgentTool('get_day_agenda').call(api, { date: '2026-09-20' }), book);
    const follow = agenda.items.find((i) => i.source === 'counseling');
    assert.deepEqual([follow.title, follow.memo, follow.kind, follow.status, follow.student_name], [COUNSELING_OMITTED, COUNSELING_OMITTED, 'counsel_parent', '예정', 'S1']);
    assert.ok(follow.task_id, 'the AI can still mark it done');
    assert.equal(agenda.items.find((i) => i.source === 'manual').title, '학부모 면담 자료 준비');
  });

  it('a proposed change of a follow-up task or a phone number tells the AI that it changes, not the stored text', async () => {
    const { api, park, task, note, run } = sensitiveSetup();
    api.saveSettings({ mcp_write_mode: 'proposal' });
    const send = connector(run);
    const done = await send('update_task_status', { task_id: task.task_id, status: '완료' });
    const phone = await send('update_student', { student_id: park.student_id, parent_phone: NEW_PHONE, grade: '중3' });
    const added = await send('create_counseling', { student_id: park.student_id, kind: '학생', counsel_date: '2026-09-12', title: COUNSEL_TITLE, content: COUNSEL_TEXT, follow_up_date: '2026-09-25', follow_up_title: FOLLOW });
    const edited = await send('update_counseling', { note_id: note.note_id, follow_up_title: '새 후속' });
    const listed = await send('list_pending_proposals', {});
    for (const sent of [done, phone, added, edited, listed]) assert.deepEqual(leaksAll(sent), [], sent);
    assert.match(done, /S1 · 상담 후속 할 일 .*: 예정 → 완료/);
    assert.match(phone, /학부모 전화 변경/);
    assert.match(phone, /학년 중2 → 중3/, 'what is not a phone number is still told');
    assert.match(added, /S1 · 2026-09-12 학생 상담 기록 추가 .*\(후속 할 일 2026-09-25\)/);
    assert.match(edited, /후속 내용|후속/);
    // The teacher's cards quote everything.
    const shown = cards(api);
    for (const part of [FOLLOW, PHONES[0], NEW_PHONE, COUNSEL_TITLE]) assert.ok(shown.includes(part), part);

    // The in-app assistant gets the same line for the same change.
    const ai = scriptedProvider([
      { toolCalls: [call('c1', 'update_task_status', { task_id: task.task_id, status: '취소' })] },
      { text: '승인해 주세요.' }
    ]);
    const out = await runAgentTurn({ message: '후속 할 일 취소해 줘' }, run, { provider: ai.provider });
    assert.deepEqual(leaksAll(outbound(ai)), []);
    assert.match(ai.results[0][0].content, /상담 후속 할 일/);
    assert.ok(out.message.proposal.calls[0].text.includes(FOLLOW));
  });

  it('a turn the connector put up reaches the in-app assistant without the text it quotes', async () => {
    const { api, park, note, run, store } = sensitiveSetup();
    api.saveSettings({ mcp_write_mode: 'proposal' });
    const send = connector(run);
    await send('update_counseling', { note_id: note.note_id, title: '새 제목', content: '새 내용' });
    const [pending] = api.listPendingProposals();
    const follow = async (conversationId, through = run) => {
      const ai = scriptedProvider([{ text: '확인했습니다.' }]);
      await runAgentTurn({ conversationId, message: '이 제안 뭐였지?' }, through, { provider: ai.provider });
      return ai.turns[0].history.map((h) => h.content).join('\n');
    };
    const history = await follow(pending.conversation_id);
    assert.deepEqual(leaksAll(history), [], history);
    assert.ok(history.includes(`${LMS.MCP_MESSAGE_PREFIX} S1 · 2026-09-10 상담 기록 수정 ${COUNSELING_OMITTED}`), history);
    assert.ok(history.includes(`[변경 제안 ${pending.proposal_id} 상태: pending]`));
    // The conversation the teacher opens is unchanged.
    assert.ok(api.getAgentConversation(pending.conversation_id).messages[0].content.includes(COUNSEL_TEXT));

    // A phone change, and a proposal saved before the AI line existed.
    await send('update_student', { student_id: park.student_id, parent_phone: NEW_PHONE });
    const second = api.listPendingProposals()[1];
    assert.deepEqual(leaksAll(await follow(second.conversation_id)), []);
    assert.ok(store.readTable('AgentProposals').every((p) => p.calls.every((c) => c.ai_text)), 'the AI line is stored with the call');
    store.writeTable('AgentProposals', store.readTable('AgentProposals').map((p) => ({ ...p, calls: p.calls.map(({ ai_text, ...c }) => c) })));
    const later = LMS.createService(store);
    const runLater = async (fn) => fn(later);
    const old = await follow(pending.conversation_id, runLater);
    assert.deepEqual(leaksAll(old), [], old);
    assert.ok(old.includes(`상담 기록 수정 ${LMS.AI_CHANGE_OMITTED}`), old);
    const listed = await connector(runLater)('list_pending_proposals', {});
    assert.deepEqual(leaksAll(listed), [], listed);
    assert.ok(listed.includes(LMS.AI_CHANGE_OMITTED));
  });

  it('with real names on, all of it goes out as before', async () => {
    const { api, task, note, run } = sensitiveSetup();
    api.saveSettings({ mcp_write_mode: 'proposal', real_name_ai: 'on' });
    const send = connector(run);
    assert.ok((await send('update_task_status', { task_id: task.task_id, status: '완료' })).includes(FOLLOW));
    assert.ok((await send('get_day_agenda', { date: '2026-09-20' })).includes(FOLLOW));
    await send('update_counseling', { note_id: note.note_id, content: '새 내용' });
    const pending = api.listPendingProposals()[1];
    const ai = scriptedProvider([{ text: '확인했습니다.' }]);
    await runAgentTurn({ conversationId: pending.conversation_id, message: '이어서' }, run, { provider: ai.provider });
    assert.ok(ai.turns[0].history[0].content.includes(COUNSEL_TEXT));
    const read = scriptedProvider([{ toolCalls: [call('c1', 'get_student_profile', { student_id: task.student_id })] }, { text: '확인했습니다.' }]);
    await runAgentTurn({ message: '프로필' }, run, { provider: read.provider });
    for (const part of [PHONES[2], PHONES[3], FOLLOW, COUNSEL_TEXT]) assert.ok(read.results[0][0].content.includes(part), part);
  });
});

describe('monthly report AI payload without real names', () => {
  function reply(text) {
    const requests = [];
    const fetch = async (url, init) => {
      requests.push(init.body);
      return { ok: true, status: 200, json: async () => ({ model: 'm', choices: [{ message: { role: 'assistant', content: text } }] }) };
    };
    return { fetch, requests };
  }
  const CONFIG = { key: 'k', baseUrl: 'https://ai.test/v1', model: 'm' };

  it('does not send the name, school or counseling text, and answers with the real name', async () => {
    const { api, park } = setup();
    const pack = api.getMonthlyReportContext(park.student_id, 2026, 9);
    const students = api.getStudents();
    const ai = reply('【학습 분석】\nS1 학생은 성실합니다.');
    const out = await buildMonthlyAiSections(pack, { config: CONFIG, fetch: ai.fetch, students });
    assert.equal(ai.requests.length, 1);
    assert.deepEqual(leaks(ai.requests[0]), []);
    const sent = JSON.parse(ai.requests[0]).messages.map((m) => m.content).join('\n');
    assert.match(sent, /"ref": "S\d+"/);
    assert.ok(sent.includes(COUNSELING_OMITTED));
    assert.match(sent, /불안해함/);
    assert.ok(!sent.includes('부모님 연락처'), 'student memo is omitted when real names are off');
    // A phone number typed into a lesson note does not go out either.
    const noted = sensitiveSetup();
    noted.api.saveLesson({ lesson_date: '2026-09-07', student_id: noted.park.student_id, class_id: noted.cls.class_id, attendance: '출석', special_note: `보강 문의 ${PHONES[0]}` });
    const second = reply('ok');
    await buildMonthlyAiSections(noted.api.getMonthlyReportContext(noted.park.student_id, 2026, 9), { config: CONFIG, fetch: second.fetch, students: noted.api.getStudents() });
    assert.match(second.requests[0], /보강 문의/);
    assert.deepEqual(leaksAll(second.requests[0]), []);
    assert.equal(out.text, `【학습 분석】\n${NAME} 학생은 성실합니다.`);
  });

  it('works without a student list and sends real data when realName is on', async () => {
    const { api, park } = setup();
    const pack = api.getMonthlyReportContext(park.student_id, 2026, 9);
    const alone = reply('ok');
    await buildMonthlyAiSections(pack, { config: CONFIG, fetch: alone.fetch });
    assert.deepEqual(leaks(alone.requests[0]), []);

    const real = reply('ok');
    await buildMonthlyAiSections(pack, { config: CONFIG, fetch: real.fetch, realName: true });
    [NAME, SCHOOL, COUNSEL_TEXT].forEach((s) => assert.ok(real.requests[0].includes(s), s));
  });
});
