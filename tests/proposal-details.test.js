'use strict';

// What a proposal card does not show on its one line (F14): the full text is kept for the teacher,
// a proposal with a long text is approved on its own, and a card that no longer says what would
// happen is not applied.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const LMS = require('../src/01_Service.js');
const { createMemoryStore, seedDemo } = require('./memory-store.js');
const { APP_SESSION, MCP_CONNECTOR, propose, apply, reject } = require('../lib/proposals.js');
const { handleToolCall } = require('../lib/mcp-server.js');
const { runAgentTurn } = require('../lib/agent.js');

const LONG = '가'.repeat(45) + ' [뒤에 숨은 글] 끝';
const long = (tag) => `${tag} ${LONG}`;

function setup() {
  const clock = {};
  const store = createMemoryStore(clock);
  const demo = seedDemo(LMS.createService(store));
  const svc = () => LMS.createService(store);
  const run = async (fn) => fn(svc());
  const [hong, kim] = demo.students.map((s) => s.student_id);
  const row = (id) => store.readTable('AgentProposals').find((p) => p.proposal_id === id);
  const put = async (tool, args, caller = APP_SESSION) => (
    await propose(caller, { message: tool, reply: '확인해 주세요.', calls: [{ tool, args }] }, run)
  ).message.proposal;
  const approve = (p, extra) => apply(APP_SESSION, { proposal_id: p.proposal_id, ...extra }, run);
  const student = (id) => svc().getStudent(id);
  const editStudent = (id, changes) => svc().updateStudent({ ...student(id), ...changes });
  return { store, clock, svc, run, row, put, approve, student, editStudent, A: demo.class.class_id, hong, kim };
}

const stale = (e) => e.code === LMS.AGENT_PROPOSAL_STALE && e.message === LMS.AGENT_PROPOSAL_STALE_MESSAGE;

describe('proposal details: what the line of the card does not show', () => {
  it('a long text that is cut on the line is kept whole, both sides', () => {
    const { svc, editStudent, hong } = setup();
    editStudent(hong, { memo: long('전') });
    const p = svc().previewAgentAction('update_student', { student_id: hong, memo: long('후'), school: '한빛중' });
    assert.doesNotMatch(p.text, /숨은 글/);
    assert.deepEqual(p.details, [{ label: '메모', before: long('전'), after: long('후'), long: true }]);
  });

  it('a change the line shows whole has no details', () => {
    const { svc, hong, A } = setup();
    assert.deepEqual(svc().previewAgentAction('update_student', { student_id: hong, memo: '수학 약함' }).details, []);
    assert.deepEqual(svc().previewAgentAction('create_task', { due_date: '2026-09-20', kind: 'admin', title: '교재 주문' }).details, []);
    assert.deepEqual(svc().previewAgentAction('cancel_class_date', { class_id: A, date: '2026-09-16', reason: '학교 행사' }).details, []);
  });

  it('a text the line leaves out is listed even when short, and marked long only when it is', () => {
    const { svc, hong } = setup();
    const short = svc().previewAgentAction('create_counseling', { student_id: hong, kind: '학생', counsel_date: '2026-09-14', title: '진로', content: '수학 상담' });
    assert.deepEqual(short.details, [{ label: '상담 내용', before: '', after: '수학 상담' }]);
    const full = svc().previewAgentAction('create_counseling', { student_id: hong, kind: '학생', counsel_date: '2026-09-14', content: LONG });
    assert.deepEqual(full.details, [{ label: '상담 내용', before: '', after: LONG, long: true }]);
    const lines = svc().previewAgentAction('create_task', { due_date: '2026-09-20', kind: 'admin', title: '교재 주문', memo: '첫 줄\n둘째 줄' });
    assert.deepEqual(lines.details, [{ label: '메모', before: '', after: '첫 줄\n둘째 줄', long: true }]);
  });

  it('an overwrite and a delete show the text that goes away', () => {
    const { svc, hong } = setup();
    svc().saveMonthlyReport({ student_id: hong, year: 2026, month: 9, report_text: long('기존 리포트'), status: '임시' });
    const over = svc().previewAgentAction('save_monthly_report', { student_id: hong, year: 2026, month: 9, report_text: long('새 리포트') });
    assert.deepEqual(over.details, [{ label: '리포트 내용', before: long('기존 리포트'), after: long('새 리포트'), long: true }]);
    svc().saveCounselingNote({ student_id: hong, kind: '학생', counsel_date: '2026-09-10', title: '진로', content: long('상담') });
    const [note] = svc().getCounselingNotes(hong);
    const gone = svc().previewAgentAction('delete_counseling', { note_id: note.note_id });
    assert.deepEqual(gone.details, [{ label: '지워지는 내용', before: long('상담'), after: '', long: true }]);
    const edit = svc().previewAgentAction('update_counseling', { note_id: note.note_id, title: '진로 상담' });
    assert.deepEqual(edit.details, [], 'the unchanged content is not listed');
  });

  it('a batch says whose text it is', () => {
    const { svc, A, hong, kim } = setup();
    const p = svc().previewAgentAction('save_lessons_batch', {
      class_id: A, lesson_date: '2026-09-07',
      items: [{ student_id: hong, special_note: long('홍') }, { student_id: kim, student_notice: '준비물 지참' }]
    });
    assert.deepEqual(p.details.map((d) => [d.label, d.after, Boolean(d.long)]), [
      ['홍길동 · 특이사항', long('홍'), true],
      ['김철수 · 학생 전달사항', '준비물 지참', false]
    ]);
  });

  it('every long text an action is given is on the line word for word or in its details', () => {
    const { store, clock, svc, A, hong, kim } = setup();
    svc().saveLesson({ student_id: hong, class_id: A, lesson_date: '2026-09-09', attendance: '출석' });
    const [lesson] = svc().getStudentLessons(hong, '2026-09-09', '2026-09-09');
    svc().saveTask({ due_date: '2026-09-20', kind: 'admin', title: '교재 주문' });
    const [task] = store.readTable('Tasks');
    svc().saveMakeupSession({ makeup_date: '2026-09-19', kind: '학생', student_id: hong, title: '보강' });
    const [makeup] = store.readTable('MakeupSessions');
    svc().saveExamPeriod({ title: '2학기 중간', start_date: '2026-10-01', end_date: '2026-10-20' });
    const [period] = store.readTable('ExamPeriods');
    svc().saveCounselingNote({ student_id: hong, kind: '학생', counsel_date: '2026-09-10', content: '상담' });
    const [note] = svc().getCounselingNotes(hong);
    const exam = { school: '한빛중', grade: '중2', school_year: '2026', semester: '2', exam_type: '중간', exam_date: '2026-10-12' };
    const calls = [
      ['create_student', { name: '박민수', grade: '중2', memo: long('a') }, ['a']],
      ['update_student', { student_id: hong, memo: long('b') }, ['b']],
      ['create_class', { class_name: '중2 B반', weekday: '화/목', start_time: '18:00', end_time: '20:00', memo: long('c'), teacher: long('d') }, ['c', 'd']],
      ['update_class', { class_id: A, memo: long('e'), current_progress: long('f'), class_homework: long('f2') }, ['e', 'f', 'f2']],
      ['cancel_class_date', { class_id: A, date: '2026-09-16', reason: long('g') }, ['g']],
      ['save_lesson', { student_id: kim, class_id: A, lesson_date: '2026-09-09', attendance: '출석', special_note: long('h'), student_notice: long('i') }, ['h', 'i']],
      ['update_lesson', { lesson_id: lesson.lesson_id, special_note: long('j'), student_notice: long('k'), progress: long('l'), homework: long('m') }, ['j', 'k', 'l', 'm']],
      ['save_lessons_batch', { class_id: A, lesson_date: '2026-09-07', class_notice: long('n'), items: [{ student_id: hong, special_note: long('o') }] }, ['n', 'o']],
      ['save_class_session', { class_id: A, lesson_date: '2026-09-14', content: long('p'), progress: long('q'), class_notice: long('r'), memo: long('s'), test_scope: long('t') }, ['p', 'q', 'r', 's', 't']],
      ['save_class_session_notice', { class_id: A, lesson_date: '2026-09-14', text: long('u') }, ['u']],
      ['save_session_homework', { class_id: A, lesson_date: '2026-09-09', titles: [long('v')] }, ['v']],
      ['save_student_homework_items', { class_id: A, student_id: hong, lesson_date: '2026-09-09', titles: [long('w')] }, ['w']],
      ['create_makeup', { kind: '반', makeup_date: '2026-09-26', class_id: A, title: long('x'), memo: long('y') }, ['x', 'y']],
      ['update_makeup', { makeup_id: makeup.makeup_id, memo: long('z') }, ['z']],
      ['create_task', { due_date: '2026-09-21', kind: 'admin', title: long('A'), memo: long('B') }, ['A', 'B']],
      ['update_task', { task_id: task.task_id, title: long('C'), memo: long('D') }, ['C', 'D']],
      ['create_counseling', { student_id: hong, kind: '학생', counsel_date: '2026-09-14', title: long('E'), content: long('F'), follow_up_date: '2026-09-21', follow_up_title: long('G') }, ['E', 'F', 'G']],
      ['update_counseling', { note_id: note.note_id, title: long('H'), content: long('I') }, ['H', 'I']],
      ['save_class_plan', { class_id: A, period_type: '일간', period_key: '2026-09-16', title: long('J'), objectives: long('K'), content: long('L'), materials: long('M'), homework: long('N'), memo: long('O') }, ['J', 'K', 'L', 'M', 'N', 'O']],
      ['create_exam_period', { title: '2학기 기말', start_date: '2026-11-20', end_date: '2026-12-10', memo: long('P') }, ['P']],
      ['update_exam_period', { exam_period_id: period.exam_period_id, memo: long('Q') }, ['Q']],
      ['save_school_exam', { ...exam, scope: long('R'), memo: long('S') }, ['R', 'S']],
      ['save_school_exams_batch', { exams: [{ ...exam, exam_type: '기말', exam_date: '2026-12-01', scope: long('T'), memo: long('U') }] }, ['T', 'U']],
      ['save_monthly_report', { student_id: hong, year: 2026, month: 9, report_text: long('V') }, ['V']]
    ];
    const missing = [];
    for (const [tool, args, tags] of calls) {
      const p = svc().previewAgentAction(tool, args);
      for (const tag of tags) {
        const text = long(tag);
        const inDetails = p.details.some((d) => d.after === text && d.long);
        if (!p.text.includes(text) && !inDetails) missing.push(`${tool}: ${tag}`);
      }
      // What is stored is what a second look at the stored arguments shows: approval depends on it.
      const card = (x) => [x.text, x.before, x.after, x.details, x.basis];
      assert.deepEqual(card(svc().previewAgentAction(tool, p.args)), card(p), tool);
      Object.assign(clock, { today: '2027-03-02', now: '2027-03-02T09:00:00' });
      assert.deepEqual(card(svc().previewAgentAction(tool, p.args)), card(p), `${tool}, months later`);
      Object.assign(clock, { today: undefined, now: undefined });
    }
    assert.deepEqual(missing, [], 'a long text that is neither on the line nor in details');
  });
});

describe('proposal details: stored for the teacher, not for the AI', () => {
  it('the pending list and the conversation carry them; a long one marks the proposal for review', async () => {
    const { svc, put, hong } = setup();
    const short = await put('update_student', { student_id: hong, school: '한빛중' });
    const hidden = await put('update_student', { student_id: hong, memo: LONG });
    const [a, b] = svc().listPendingProposals();
    assert.deepEqual([a.proposal_id, a.review, a.calls[0].details], [short.proposal_id, false, []]);
    assert.deepEqual([b.proposal_id, b.review, b.calls[0].details], [hidden.proposal_id, true, [{ label: '메모', before: '', after: LONG, long: true }]]);
    assert.deepEqual(hidden.calls[0].details, b.calls[0].details);
    assert.equal(LMS.agentCallNeedsReview(hidden.calls[0]), true);
    assert.equal(LMS.agentCallNeedsReview(short.calls[0]), false);
  });

  it('the connector and the assistant are told the line only, with real names on or off', async () => {
    for (const realNames of ['', 'on']) {
      const { svc, run, hong } = setup();
      svc().saveSettings({ mcp_write_mode: 'proposal', real_name_ai: realNames });
      const send = async (name, args) => (await handleToolCall(name, args, { run, mode: 'proposal', rateLimit: 0 })).content[0].text;
      const made = await send('update_student', { student_id: hong, memo: LONG });
      const listed = await send('list_pending_proposals', {});
      const [pending] = svc().listPendingProposals();
      assert.equal(pending.calls[0].details[0].after, LONG);
      const turns = [];
      const provider = (turn) => {
        turns.push(turn);
        return { async send() { return { text: '확인했습니다.', toolCalls: [], model: 'fake' }; }, addToolResults() {} };
      };
      await runAgentTurn({ conversationId: pending.conversation_id, message: '이어서' }, run, { provider });
      for (const text of [made, listed, JSON.stringify(turns)]) assert.doesNotMatch(text, /숨은 글/, realNames || 'off');
    }
  });
});

describe('proposal apply: the card must still say what would happen', () => {
  it('a text the teacher changed after the proposal is not overwritten; the card is brought up to date', async () => {
    const { row, put, approve, student, editStudent, hong } = setup();
    editStudent(hong, { memo: '기존 메모' });
    const p = await put('update_student', { student_id: hong, memo: 'AI가 쓴 메모' });
    editStudent(hong, { memo: '강사가 그 사이 고친 메모' });
    await assert.rejects(() => approve(p), stale);
    assert.equal(student(hong).memo, '강사가 그 사이 고친 메모');
    const kept = row(p.proposal_id);
    assert.equal(kept.status, 'pending');
    assert.match(kept.calls[0].text, /메모 강사가 그 사이 고친 메모 → AI가 쓴 메모/);
    assert.equal(kept.summary, kept.calls[0].text);
    const done = await approve(p);
    assert.deepEqual([done.status, done.verification_status], ['applied', 'verified']);
    assert.equal(student(hong).memo, 'AI가 쓴 메모');
  });

  it('a change past the part the line shows counts too', async () => {
    const { row, put, approve, student, editStudent, hong } = setup();
    editStudent(hong, { memo: LONG });
    const p = await put('update_student', { student_id: hong, memo: '새 메모' });
    editStudent(hong, { memo: LONG + ' 강사가 덧붙임' });
    await assert.rejects(() => approve(p), stale);
    assert.equal(student(hong).memo, LONG + ' 강사가 덧붙임');
    assert.equal(row(p.proposal_id).calls[0].details[0].before, LONG + ' 강사가 덧붙임');
  });

  it('a change somewhere else does not hold it up', async () => {
    const { put, approve, student, editStudent, hong, kim } = setup();
    const p = await put('update_student', { student_id: hong, memo: '새 메모' });
    editStudent(hong, { parent_phone: '010-1234-5678' });
    editStudent(kim, { memo: '다른 학생' });
    assert.equal((await approve(p)).status, 'applied');
    assert.deepEqual([student(hong).memo, student(hong).parent_phone], ['새 메모', '010-1234-5678']);
  });

  it('calls of one proposal are checked before any runs, so one may build on another', async () => {
    const { run, approve, student, hong } = setup();
    const made = await propose(APP_SESSION, { message: '둘', reply: '확인', calls: [
      { tool: 'update_student', args: { student_id: hong, memo: '첫째' } },
      { tool: 'update_student', args: { student_id: hong, memo: '둘째' } }
    ] }, run);
    // Checked one at a time, the second would find the memo the first just wrote and be held.
    const done = await approve(made.message.proposal);
    assert.deepEqual([done.status, done.verification_status], ['applied', 'verified']);
    assert.equal(student(hong).memo, '둘째');
  });

  it('only the chosen calls are checked', async () => {
    const { run, approve, student, editStudent, hong, kim } = setup();
    const made = await propose(APP_SESSION, { message: '둘', reply: '확인', calls: [
      { tool: 'update_student', args: { student_id: hong, memo: '홍 메모' } },
      { tool: 'update_student', args: { student_id: kim, memo: '김 메모' } }
    ] }, run);
    editStudent(kim, { memo: '강사가 고침' });
    const done = await approve(made.message.proposal, { selected: [0] });
    assert.equal(done.status, 'applied');
    assert.deepEqual([student(hong).memo, student(kim).memo], ['홍 메모', '강사가 고침']);
  });

  it('a change the teacher types on the card is applied; it is the stored proposal that is checked', async () => {
    const { put, approve, student, hong } = setup();
    const p = await put('update_student', { student_id: hong, memo: 'AI가 쓴 메모' });
    const done = await approve(p, { overrides: { 0: { memo: '강사가 고쳐 쓴 메모' } } });
    assert.equal(done.status, 'applied');
    assert.equal(student(hong).memo, '강사가 고쳐 쓴 메모');
  });

  it('a proposal stored before details existed is shown whole first, then applied', async () => {
    const { store, row, put, approve, student, hong } = setup();
    const hidden = await put('update_student', { student_id: hong, memo: LONG });
    const plain = await put('update_student', { student_id: hong, school: '한빛중' });
    const rows = store.readTable('AgentProposals').map((r) => ({ ...r, calls: r.calls.map(({ details, basis, ...call }) => call) }));
    store.writeTable('AgentProposals', rows);
    assert.equal(row(hidden.proposal_id).calls[0].details, undefined);
    assert.equal((await approve(plain)).status, 'applied', 'nothing was hidden: applies as before');
    await assert.rejects(() => approve(hidden), stale);
    assert.equal(student(hong).memo, '');
    assert.equal(row(hidden.proposal_id).calls[0].details[0].after, LONG);
    assert.equal((await approve(hidden)).status, 'applied');
    assert.equal(student(hong).memo, LONG);
  });

  it('a stored card whose keys come back in another order (jsonb) is the same card', async () => {
    const { store, put, approve, student, editStudent, hong } = setup();
    editStudent(hong, { memo: long('전') });
    const p = await put('update_student', { student_id: hong, memo: long('후'), school: '한빛중' });
    const flip = (v) => (Array.isArray(v) ? v.map(flip)
      : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).reverse().map((k) => [k, flip(v[k])])) : v);
    store.writeTable('AgentProposals', store.readTable('AgentProposals').map(flip));
    assert.deepEqual(Object.keys(store.readTable('AgentProposals')[0].calls[0].details[0]), ['long', 'after', 'before', 'label']);
    assert.equal((await approve(p)).status, 'applied');
    assert.equal(student(hong).memo, long('후'));
  });

  it('a change that can no longer be made fails as before', async () => {
    const { row, put, approve, editStudent, hong } = setup();
    const p = await put('update_student', { student_id: hong, memo: '같은 메모' });
    editStudent(hong, { memo: '같은 메모' });
    await assert.rejects(() => approve(p), /바뀌는 내용이 없습니다/);
    assert.equal(row(p.proposal_id).status, 'failed');
  });
});

describe('proposal apply: several at once', () => {
  it('leaves a proposal with a long text pending; it is applied on its own, and can be rejected in a batch', async () => {
    const { run, row, put, approve, student, hong, kim } = setup();
    const short = await put('update_student', { student_id: hong, school: '한빛중' });
    const hidden = await put('update_student', { student_id: hong, memo: LONG }, MCP_CONNECTOR);
    const other = await put('update_student', { student_id: kim, memo: LONG });
    const { results } = await apply(APP_SESSION, { proposal_ids: [short.proposal_id, hidden.proposal_id, other.proposal_id] }, run);
    assert.deepEqual(results, [
      { proposal_id: short.proposal_id, status: 'applied', verification_status: 'verified', error: '' },
      { proposal_id: hidden.proposal_id, status: 'pending', verification_status: '', error: LMS.AGENT_PROPOSAL_REVIEW_MESSAGE },
      { proposal_id: other.proposal_id, status: 'pending', verification_status: '', error: LMS.AGENT_PROPOSAL_REVIEW_MESSAGE }
    ]);
    assert.deepEqual([student(hong).school, student(hong).memo], ['한빛중', '']);
    assert.equal((await approve(hidden)).status, 'applied');
    assert.equal(student(hong).memo, LONG);
    const rejected = await reject(APP_SESSION, { proposal_ids: [other.proposal_id] }, run);
    assert.equal(rejected.results[0].status, 'rejected');
    assert.equal(row(other.proposal_id).status, 'rejected');
  });

  it('one whose card went out of date stays pending with the reason; the others are applied', async () => {
    const { run, row, put, student, editStudent, hong, kim } = setup();
    const a = await put('update_student', { student_id: hong, memo: '홍 메모' });
    const b = await put('update_student', { student_id: kim, memo: '김 메모' });
    editStudent(hong, { memo: '강사가 고침' });
    const { results } = await apply(APP_SESSION, { proposal_ids: [a.proposal_id, b.proposal_id] }, run);
    assert.deepEqual(results, [
      { proposal_id: a.proposal_id, status: 'pending', verification_status: '', error: LMS.AGENT_PROPOSAL_STALE_MESSAGE },
      { proposal_id: b.proposal_id, status: 'applied', verification_status: 'verified', error: '' }
    ]);
    assert.deepEqual([student(hong).memo, student(kim).memo], ['강사가 고침', '김 메모']);
    assert.match(row(a.proposal_id).calls[0].text, /강사가 고침 → 홍 메모/);
  });

  it('two proposals for the same text: the second is held back once the first is applied', async () => {
    const { run, put, student, hong } = setup();
    const a = await put('update_student', { student_id: hong, memo: '첫째' });
    const b = await put('update_student', { student_id: hong, memo: '둘째' });
    const { results } = await apply(APP_SESSION, { proposal_ids: [a.proposal_id, b.proposal_id] }, run);
    assert.deepEqual(results.map((r) => [r.status, r.error]), [['applied', ''], ['pending', LMS.AGENT_PROPOSAL_STALE_MESSAGE]]);
    assert.equal(student(hong).memo, '첫째');
  });
});

describe('proposal details: short texts and texts outside the schema', () => {
  it('a short text is not taken for shown because it occurs inside something else on the line', () => {
    const { svc, A } = setup();
    const memo = (text) => svc().previewAgentAction('create_task', { due_date: '2026-09-20', kind: 'admin', title: '교재 주문', memo: text }).details;
    assert.deepEqual(memo('20'), [{ label: '메모', before: '', after: '20' }], 'inside the date');
    assert.deepEqual(memo('교재'), [{ label: '메모', before: '', after: '교재' }], 'inside the title');
    assert.deepEqual(memo('교재 주문'), [{ label: '메모', before: '', after: '교재 주문' }], 'the same text as the title: one place on the line');
    svc().saveClassPlan({ class_id: A, period_type: '일간', period_key: '2026-09-16', title: '일차함수', content: '기울기' });
    const edit = svc().previewAgentAction('save_class_plan', { class_id: A, period_type: '일간', period_key: '2026-09-16', objectives: '일차함수', homework: '16' });
    assert.match(edit.text, /목표·숙제/);
    assert.deepEqual(edit.details, [{ label: '목표', before: '', after: '일차함수' }, { label: '숙제', before: '', after: '16' }]);
  });

  it('a long text the stored arguments hold outside the schema is still listed', () => {
    const registry = LMS.createAgentActions();
    registry.define({ try_action: {
      label: '시험', progress: '시험 준비 중', description: '시험용 action',
      parameters: { type: 'object', properties: { memo: { type: 'string', description: '메모' } }, required: [] },
      preview: (svc, args) => ({ args: { memo: args.memo, renamed: { deep: [long('깊이')] }, status: '운영' }, target: {}, before: '', after: '', text: '시험' }),
      run: () => ({}),
      verify: () => ({ ok: true, after: '' })
    } });
    const p = registry.preview({ table: () => [] }, 'try_action', { memo: '짧은 메모' });
    assert.deepEqual(p.details, [
      { label: '메모', before: '', after: '짧은 메모' },
      { label: '그 밖의 내용(deep)', before: '', after: long('깊이'), long: true }
    ]);
  });

  it('a new class keeps only the fields its tool offers', async () => {
    const { put } = setup();
    const p = await put('create_class', { class_name: '새 반', weekday: '화/목', start_time: '18:00', end_time: '20:00', memo: '메모', current_progress: LONG, class_homework: '첫 줄\n둘째 줄' });
    assert.deepEqual(Object.keys(p.calls[0].args).sort(), ['class_name', 'class_type', 'end_time', 'memo', 'start_time', 'status', 'weekday']);
  });

  it('the units of a student\'s own book are listed, before and after', async () => {
    const { svc, put, run, row, approve, hong, A } = setup();
    const first = await put('set_student_textbooks', { student_id: hong, textbooks: [{ name: '쎈 B', class_id: A, units: [{ title: '1. 다항식' }, { title: long('2단원') }] }] });
    assert.deepEqual(first.calls[0].details, [{ label: '「쎈 B」 단원', before: '', after: `· 1. 다항식\n· ${long('2단원')}`, long: true }]);
    const { results } = await apply(APP_SESSION, { proposal_ids: [first.proposal_id] }, run);
    assert.equal(results[0].error, LMS.AGENT_PROPOSAL_REVIEW_MESSAGE);
    assert.equal((await approve(first)).status, 'applied');

    // A proposal to mark a unit done; the teacher adds a unit meanwhile.
    const books = () => LMS.studentTextbooks(svc().getStudent(hong));
    const units = () => LMS.studentCurriculum(svc().getStudent(hong));
    const [book] = books();
    const sent = (list) => [{ book_id: book.book_id, name: book.name, class_id: A, units: list }];
    const second = await put('set_student_textbooks', { student_id: hong, textbooks: sent([{ title: '1. 다항식', completed: true }, { title: long('2단원') }]) });
    assert.match(second.calls[0].text, /단원 2개\(끝냄 1개\)/);
    svc().saveStudentTextbooks({ student_id: hong, textbooks: books(), curriculum: units().concat([{ book_id: book.book_id, title: '강사가 넣은 3단원' }]) });
    assert.equal(units().length, 3);
    await assert.rejects(() => approve(second), stale);
    assert.equal(units().length, 3, 'the unit the teacher added is still there');
    assert.match(row(second.proposal_id).calls[0].details[0].before, /강사가 넣은 3단원/);
  });
});

describe('proposal apply: what the change would overwrite or delete, shown or not', () => {
  it('a batch save lists the notes it replaces or empties, and is held when one was written since', async () => {
    const { svc, row, put, approve, A, hong } = setup();
    const lesson = () => svc().getStudentLessons(hong, '2026-09-07', '2026-09-07')[0];
    svc().saveLesson({ student_id: hong, class_id: A, lesson_date: '2026-09-07', attendance: '출석', special_note: '기존 특이사항', student_notice: '기존 전달' });
    const args = { class_id: A, lesson_date: '2026-09-07', items: [{ student_id: hong, attendance: '출석', special_note: '새 특이사항' }] };
    const p = await put('save_lessons_batch', args);
    assert.deepEqual(p.calls[0].details, [
      { label: '홍길동 · 특이사항', before: '기존 특이사항', after: '새 특이사항' },
      { label: '홍길동 · 학생 전달사항', before: '기존 전달', after: '' }
    ]);
    svc().saveLesson({ ...lesson(), student_notice: '강사가 그 뒤에 쓴 전달사항' });
    await assert.rejects(() => approve(p), stale);
    assert.equal(lesson().student_notice, '강사가 그 뒤에 쓴 전달사항');
    assert.equal(row(p.proposal_id).calls[0].details[1].before, '강사가 그 뒤에 쓴 전달사항');
    assert.equal((await approve(p)).status, 'applied');
    assert.deepEqual([lesson().special_note, lesson().student_notice], ['새 특이사항', '']);
  });

  it('a batch save over a record lists every stored value it replaces, not only texts', async () => {
    const { svc, row, put, approve, A, hong } = setup();
    const lesson = () => svc().getStudentLessons(hong, '2026-09-07', '2026-09-07')[0];
    svc().saveLesson({ student_id: hong, class_id: A, lesson_date: '2026-09-07', attendance: '출석' });
    const p = await put('save_lessons_batch', { class_id: A, lesson_date: '2026-09-07', items: [{ student_id: hong, attendance: '출석', special_note: '새 특이사항' }] });
    svc().saveLesson({ ...lesson(), concentration: 'B' });
    await assert.rejects(() => approve(p), stale);
    assert.equal(lesson().concentration, 'B');
    assert.deepEqual(row(p.proposal_id).calls[0].details.find((d) => d.label === '홍길동 · 집중도'), { label: '홍길동 · 집중도', before: 'B', after: '' });
  });

  it('a value the card does not show at all counts too', async () => {
    const { store, svc, row, put, approve } = setup();
    svc().saveTask({ due_date: '2026-09-20', kind: 'admin', title: '교재 주문' });
    const task = () => store.readTable('Tasks')[0];
    const p = await put('delete_task', { task_id: task().task_id });
    svc().saveTask({ ...task(), kind: 'other' });
    await assert.rejects(() => approve(p), stale);
    assert.equal(store.readTable('Tasks').length, 1);
    const kept = row(p.proposal_id).calls[0];
    const card = (c) => [c.text, c.before, c.after, c.details];
    assert.deepEqual(card(kept), card(p.calls[0]), 'the card reads the same');
    assert.notEqual(kept.basis, p.calls[0].basis);
    assert.equal((await approve(p)).status, 'applied');
    assert.equal(store.readTable('Tasks').length, 0);
  });

  it('an edit of a school exam shows the range and memo it replaces, and is held when they were written since', async () => {
    const { store, svc, put, approve } = setup();
    const exam = { school: '한빛중', grade: '중2', school_year: '2026', semester: '2', exam_type: '중간', exam_date: '2026-10-12' };
    svc().saveSchoolExam({ ...exam, scope: '1~3단원', memo: '서술형 40%' });
    const stored = () => store.readTable('SchoolExams')[0];
    const p = await put('save_school_exam', { ...exam, exam_date: '2026-10-13' });
    assert.deepEqual(p.calls[0].details, [
      { label: '시험 범위', before: '1~3단원', after: '' }, { label: '메모', before: '서술형 40%', after: '' }
    ]);
    svc().saveSchoolExam({ ...stored(), memo: '강사가 고친 메모' });
    await assert.rejects(() => approve(p), stale);
    assert.deepEqual([stored().exam_date, stored().memo], ['2026-10-12', '강사가 고친 메모']);
    const batch = await put('save_school_exams_batch', { exams: [{ ...exam, exam_date: '2026-10-14', scope: '1~4단원' }] });
    assert.deepEqual(batch.calls[0].details.map((d) => [d.label, d.before, d.after]), [
      ['한빛중 중2 2026년 2학기 중간 · 시험 범위', '1~3단원', '1~4단원'], ['한빛중 중2 2026년 2학기 중간 · 메모', '강사가 고친 메모', '']
    ]);
  });

  it('a delete is held when the row was written since, and shows the text that goes with it', async () => {
    const { store, svc, row, put, approve, A } = setup();
    svc().saveTask({ due_date: '2026-09-20', kind: 'admin', title: '교재 주문' });
    const task = () => store.readTable('Tasks')[0];
    const p = await put('delete_task', { task_id: task().task_id });
    assert.deepEqual(p.calls[0].details, []);
    svc().saveTask({ ...task(), memo: '강사가 그 뒤에 적은 메모' });
    await assert.rejects(() => approve(p), stale);
    assert.equal(task().memo, '강사가 그 뒤에 적은 메모');
    assert.deepEqual(row(p.proposal_id).calls[0].details, [{ label: '지워지는 메모', before: '강사가 그 뒤에 적은 메모', after: '' }]);
    assert.equal((await approve(p)).status, 'applied');
    assert.equal(store.readTable('Tasks').length, 0);

    svc().saveClassPlan({ class_id: A, period_type: '일간', period_key: '2026-09-16', title: '일차함수', content: '기울기' });
    const plan = () => store.readTable('ClassPlans')[0];
    const q = await put('delete_class_plan', { plan_id: plan().plan_id });
    assert.deepEqual(q.calls[0].details, [{ label: '지워지는 내용', before: '기울기', after: '' }]);
    svc().saveClassPlan({ ...plan(), content: '강사가 다시 쓴 내용' });
    await assert.rejects(() => approve(q), stale);
    assert.equal(plan().content, '강사가 다시 쓴 내용');
  });

  it('a change that only adds is not held by other additions', async () => {
    const { svc, put, approve } = setup();
    const p = await put('create_student', { name: '박민수', grade: '중2' });
    const q = await put('create_task', { due_date: '2026-09-21', kind: 'admin', title: '교재 주문' });
    svc().createStudent({ name: '강사가 등록한 학생', grade: '중2', parent_phone: '010-0000-0000', enrollment_date: '2026-09-01', status: '재원' });
    svc().saveTask({ due_date: '2026-09-22', kind: 'admin', title: '강사가 넣은 할 일' });
    assert.equal((await approve(p)).status, 'applied');
    assert.equal((await approve(q)).status, 'applied');
    assert.equal(p.calls[0].basis, '');
  });

  it('working out what a change would overwrite saves nothing', async () => {
    const { store, svc, hong } = setup();
    const before = JSON.stringify(['Students', 'Tasks', '_Meta', 'AgentProposals'].map((n) => store.readTable(n)));
    const p = svc().previewAgentAction('update_student', { student_id: hong, memo: '새 메모' });
    assert.match(p.basis, /^[0-9a-f]+$/);
    svc().previewAgentAction('create_task', { due_date: '2026-09-21', kind: 'admin', title: '교재 주문' });
    assert.equal(JSON.stringify(['Students', 'Tasks', '_Meta', 'AgentProposals'].map((n) => store.readTable(n))), before);
    assert.throws(() => svc().runAgentActionOnScratch('update_student', p.args), /scratch copy only/);
    assert.equal(svc().getStudent(hong).memo, '');
  });
});

describe('proposal apply: the card that was read', () => {
  it('an approval that names another card than the stored one is not applied', async () => {
    const { svc, row, put, approve, student, editStudent, hong } = setup();
    const p = await put('update_student', { student_id: hong, memo: 'AI가 쓴 메모' });
    assert.equal(p.card, svc().listPendingProposals()[0].card);
    await assert.rejects(() => approve(p, { seen: 'another-card' }), stale);
    assert.equal(student(hong).memo, '');
    // The data changes; the first attempt brings the stored card up to date.
    editStudent(hong, { memo: '강사가 고친 메모' });
    await assert.rejects(() => approve(p, { seen: p.card }), stale);
    const now = svc().listPendingProposals()[0].card;
    assert.notEqual(now, p.card);
    // A screen that still shows the old card (its refresh failed, another tab) cannot approve the new one.
    await assert.rejects(() => approve(p, { seen: p.card }), stale);
    assert.equal(student(hong).memo, '강사가 고친 메모');
    assert.equal(row(p.proposal_id).status, 'pending');
    assert.equal((await approve(p, { seen: now })).status, 'applied');
    assert.equal(student(hong).memo, 'AI가 쓴 메모');
  });

  it('several at once: each is checked against the card the list showed', async () => {
    const { svc, run, put, student, hong, kim } = setup();
    const a = await put('update_student', { student_id: hong, school: '한빛중' });
    const b = await put('update_student', { student_id: kim, school: '푸른중' });
    const { results } = await apply(APP_SESSION, { proposal_ids: [a.proposal_id, b.proposal_id], seen: { [a.proposal_id]: a.card, [b.proposal_id]: 'old' } }, run);
    assert.deepEqual(results.map((r) => [r.status, r.error]), [['applied', ''], ['pending', LMS.AGENT_PROPOSAL_STALE_MESSAGE]]);
    assert.deepEqual([student(hong).school, student(kim).school], ['한빛중', '']);
    assert.equal(svc().listPendingProposals().length, 1);
  });

  it('what the teacher types on the card can rescue stored arguments that no longer run', async () => {
    const { row, put, approve, student, editStudent, hong } = setup();
    const p = await put('update_student', { student_id: hong, memo: '같은 메모' });
    editStudent(hong, { memo: '같은 메모' });
    const done = await approve(p, { overrides: { 0: { memo: '강사가 카드에서 고친 메모' } } });
    assert.equal(done.status, 'applied');
    assert.equal(student(hong).memo, '강사가 카드에서 고친 메모');
    assert.equal(row(p.proposal_id).status, 'applied');
  });
});

describe('proposal details: the assistant\'s own write tools', () => {
  it('the result a write tool gives back to the AI has the line, not the details', async () => {
    const { svc, run, hong, A } = setup();
    svc().saveSettings({ real_name_ai: 'on' });
    const results = [];
    let step = 0;
    const provider = () => ({
      async send() {
        step += 1;
        return step === 1
          ? { text: '', toolCalls: [{ id: 't1', name: 'set_student_textbooks', args: { student_id: hong, textbooks: [{ name: '쎈 B', class_id: A, units: [{ title: LONG }] }] } }], model: 'fake' }
          : { text: '제안했습니다.', toolCalls: [], model: 'fake' };
      },
      addToolResults(list) { results.push(...list); }
    });
    await runAgentTurn({ message: '개별 교재 넣어줘' }, run, { provider });
    const [pending] = svc().listPendingProposals();
    assert.equal(pending.calls[0].details[0].after, `· ${LONG}`);
    assert.equal(results.length, 1);
    assert.match(results[0].content, /단원 1개/);
    assert.doesNotMatch(JSON.stringify(results), /숨은 글/);
  });
});
