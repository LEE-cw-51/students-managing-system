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
  return { api, park, choi, run };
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

  it('leaves the change line of other tools as it is, and gives no detail when the line is not the expected shape', () => {
    const { counselingChangeForAi } = require('../lib/ai-alias.js');
    assert.equal(counselingChangeForAi('create_task', '할 일 추가: 교재 주문'), '할 일 추가: 교재 주문');
    assert.equal(counselingChangeForAi('update_counseling', '형식이 바뀐 문장: 비밀 내용'), `상담 기록 수정 ${COUNSELING_OMITTED}`);
    assert.equal(counselingChangeForAi('delete_counseling', ''), `상담 기록 삭제 ${COUNSELING_OMITTED}`);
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
