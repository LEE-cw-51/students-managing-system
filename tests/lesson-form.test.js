'use strict';

// The lesson record screen without a browser: getTodayClassSession → initialForm → (edits) → savePayload
// → saveTodaySession on the real service, then what was stored and what the screen would show next.

const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const LMS = require('../src/01_Service.js');
const { createMemoryStore } = require('./memory-store.js');

const GIVEN = '2026-10-21'; // Wednesday: homework is given
const DAY = '2026-10-26'; // Monday: the day on the screen

let form;
before(async () => { form = await import('../lib/lesson-form.js'); });

/** A 월/수 class of three; `books` are the class's textbooks. */
function setup({ books = [] } = {}) {
  const store = createMemoryStore({ today: DAY, now: DAY + 'T09:00:00' });
  const api = LMS.createService(store);
  api.ensureSchema();
  const classId = api.createClass({ class_name: 'A반', weekday: '월/수', start_time: '18:00', end_time: '20:00', textbooks: books }).class_id;
  const add = (name) => api.createStudent({ name, class_id: classId, enrollment_date: '2026-03-01' }).student_id;
  const [ga, na, da] = ['가', '나', '다'].map(add);
  const load = (date = DAY) => api.getTodayClassSession(date, classId);
  /** Opens the screen, applies edit(form state) and saves. Returns what was sent. */
  const save = (edit = () => {}, date = DAY) => {
    const data = load(date);
    const state = form.initialForm(data);
    edit(state);
    const sent = form.savePayload(data, state);
    api.saveTodaySession(sent);
    return sent;
  };
  const lesson = (id, date = DAY) => api.getLessons(date, classId).find((l) => l.student_id === id);
  const row = (sent, id) => sent.students.find((s) => s.student_id === id);
  return { store, api, classId, add, ga, na, da, load, save, lesson, row };
}

/** Opening a saved day and pressing save must store the same rows (updated_at aside). */
function assertResaveKeeps(s) {
  const rows = () => ['Lessons', 'ClassSessions', 'HomeworkItems', 'HomeworkChecks']
    .map((t) => s.store.readTable(t).map(({ updated_at, ...rest }) => rest));
  const before = JSON.parse(JSON.stringify(rows()));
  const shown = form.initialForm(s.load());
  s.save();
  assert.deepEqual(JSON.parse(JSON.stringify(rows())), before);
  assert.deepEqual(form.initialForm(s.load()), shown);
}

describe('lesson record form: a new day', () => {
  it('starts with everyone 출석, nothing graded and no test', () => {
    const s = setup();
    const state = form.initialForm(s.load());
    assert.deepEqual(Object.values(state.students).map((v) => [v.attendance, v.test_score, v.concentration, v.assignment_manual]),
      [['출석', '', '', ''], ['출석', '', '', ''], ['출석', '', '', '']]);
    assert.equal(state.session.test_on, false);
    assert.deepEqual(state.checks, {});
    assert.deepEqual(state.homework, []);
  });

  it('starts the last homework at A, but not for a student who was 결석 the day it was given', () => {
    const s = setup();
    s.save((f) => {
      f.homework = [{ item_id: '', book_id: '', text: 'p1' }, { item_id: '', book_id: '', text: 'p2' }];
      f.students[s.na].attendance = '결석';
    }, GIVEN);
    const { checks } = form.initialForm(s.load());
    assert.deepEqual(Object.values(checks[s.ga]), ['A', 'A']);
    assert.deepEqual(Object.values(checks[s.na]), ['', '']);
  });

  it('keeps stored grades as they are: an item left ungraded does not turn into A', () => {
    const s = setup();
    s.save((f) => { f.homework = ['p1', 'p2'].map((text) => ({ item_id: '', book_id: '', text })); }, GIVEN);
    s.save((f) => { const ids = Object.keys(f.checks[s.ga]); f.checks[s.ga] = { [ids[0]]: 'C', [ids[1]]: '' }; });
    assert.deepEqual(Object.values(form.initialForm(s.load()).checks[s.ga]), ['C', '']);
    assertResaveKeeps(s);
  });
});

describe('lesson record form: 결석', () => {
  it('sends no score for a student marked 결석 after a score was typed, and stores the 결석 marks', () => {
    const s = setup();
    s.save((f) => { f.homework = [{ item_id: '', book_id: '', text: 'p1' }]; }, GIVEN);
    const sent = s.save((f) => {
      Object.assign(f.session, { test_on: true, test_title: '확인', test_max_score: '10' });
      Object.assign(f.students[s.ga], { test_score: '8', concentration: 'A' });
      Object.assign(f.students[s.na], { test_score: '7', concentration: 'B', test_own: true, own_test_max: '20', attendance: '결석' });
    });
    const away = s.row(sent, s.na);
    assert.deepEqual([away.test_status, away.test_score, away.test_own], ['미실시', '', '']);
    assert.equal(s.row(sent, s.ga).test_score, '8');
    const stored = s.lesson(s.na);
    assert.deepEqual([stored.attendance, stored.assignment_completion, stored.concentration, stored.test_status], ['결석', 'ABSENT', 'ABSENT', '미실시']);
    assert.equal(s.lesson(s.ga).assignment_completion, 'A');
    assertResaveKeeps(s);
  });

  it('opens a 결석 record without the ABSENT marks, so changing it back to 출석 sends blanks', () => {
    const s = setup();
    s.save((f) => { f.students[s.na].attendance = '결석'; });
    const v = form.initialForm(s.load()).students[s.na];
    assert.deepEqual([v.attendance, v.concentration, v.assignment_manual], ['결석', '', '']);
    s.save((f) => { f.students[s.na].attendance = '출석'; });
    const stored = s.lesson(s.na);
    assert.deepEqual([stored.attendance, stored.concentration, stored.assignment_completion], ['출석', '', '']);
  });
});

describe('lesson record form: tests', () => {
  it('one student on another paper: own title, max and difficulty; the others keep the class paper', () => {
    const s = setup();
    s.save((f) => {
      Object.assign(f.session, { test_on: true, test_title: '단원', test_max_score: '10', test_difficulty: '중' });
      f.students[s.ga].test_score = '9';
      Object.assign(f.students[s.na], { test_own: true, test_score: '17.5', own_test_title: ' 보충 ', own_test_max: '20', own_test_difficulty: '상' });
    });
    const pick = (l) => [l.test_status, Number(l.test_score), Number(l.test_max_score), l.test_difficulty, l.test_own];
    assert.deepEqual(pick(s.lesson(s.ga)), ['실시', 9, 10, '중', '']);
    assert.deepEqual(pick(s.lesson(s.na)), ['실시', 17.5, 20, '상', 'Y']);
    assert.equal(s.lesson(s.na).test_title, '보충');
    assert.equal(s.lesson(s.da).test_status, '미실시');
    const v = form.initialForm(s.load()).students;
    assert.deepEqual([v[s.na].test_own, v[s.na].own_test_title, v[s.na].own_test_max, v[s.na].test_score], [true, '보충', '20', '17.5']);
    assert.deepEqual([v[s.ga].test_own, v[s.ga].own_test_title, v[s.ga].own_test_max], [false, '', '']);
    assertResaveKeeps(s);
  });

  it('a score of 0 is a score', () => {
    const s = setup();
    s.save((f) => { Object.assign(f.session, { test_on: true, test_max_score: '10' }); f.students[s.ga].test_score = '0'; });
    assert.equal(s.lesson(s.ga).test_status, '실시');
    assert.equal(form.initialForm(s.load()).students[s.ga].test_score, '0');
  });

  it('unticking the test clears it for the class and every student', () => {
    const s = setup();
    s.save((f) => {
      Object.assign(f.session, { test_on: true, test_title: '단원', test_max_score: '10', test_scope: '3단원' });
      f.students[s.ga].test_score = '9';
      Object.assign(f.students[s.na], { test_own: true, test_score: '5', own_test_max: '20' });
    });
    const sent = s.save((f) => { f.session.test_on = false; });
    assert.deepEqual([sent.session.test_title, sent.session.test_max_score, sent.session.test_scope], ['', '', '']);
    assert.deepEqual([s.ga, s.na].map((id) => [s.lesson(id).test_status, s.lesson(id).test_own]), [['미실시', ''], ['미실시', '']]);
    assert.equal(form.initialForm(s.load()).session.test_on, false);
  });
});

describe('lesson record form: homework', () => {
  const books = [{ book_id: 'b1', name: '개념원리', from: '2026-09-01', to: '' }, { book_id: 'b2', name: '쎈', from: '2026-09-01', to: '' }];

  it('sends lines in textbook order with 교재 외 last, trimmed and without blank ones', () => {
    const s = setup({ books });
    const [b1, b2] = s.load().homework_books.map((b) => b.book_id);
    const sent = s.save((f) => {
      f.homework = [['', '오답 노트'], [b2, ' 12쪽 '], [b1, '  '], [b1, '80쪽']].map(([book_id, text]) => ({ item_id: '', book_id, text }));
    });
    assert.deepEqual(sent.homework_items.map((h) => [h.book_id, h.text]), [[b1, '80쪽'], [b2, '12쪽'], ['', '오답 노트']]);
    assertResaveKeeps(s);
  });

  it('own homework goes to that student only, and 반 숙제 제외 leaves the class homework out', () => {
    const s = setup();
    s.save((f) => {
      f.homework = [{ item_id: '', book_id: '', text: '반 숙제' }];
      f.students[s.ga].personal_homework = [{ item_id: '', book_id: '', text: '보충 3쪽' }, { item_id: '', book_id: '', text: ' ' }];
      Object.assign(f.students[s.na], { homework_replace_class: true, personal_homework: [{ item_id: '', book_id: '', text: '따로' }] });
    }, GIVEN);
    assert.deepEqual([s.ga, s.na, s.da].map((id) => s.lesson(id, GIVEN).homework), ['반 숙제\n보충 3쪽', '따로', '반 숙제']);
    // The next lesson checks each student on what they were given.
    const data = s.load();
    const titles = (id) => form.priorItemsForStudent(data.prior_homework, id).map((it) => it.title);
    assert.deepEqual([s.ga, s.na, s.da].map(titles), [['반 숙제', '보충 3쪽'], ['따로'], ['반 숙제']]);
    const sent = form.savePayload(data, form.initialForm(data));
    assert.equal(sent.prior.assigned_date, GIVEN);
    assert.deepEqual([s.ga, s.na, s.da].map((id) => sent.prior.checks.filter((c) => c.student_id === id).length), [2, 1, 1]);
  });

  it('own homework may use the student’s own textbook', () => {
    const s = setup({ books });
    const [own] = s.api.saveStudentTextbooks({ student_id: s.ga, textbooks: [{ name: '블랙라벨', class_id: '' }] }).textbooks;
    const sent = s.save((f) => { f.students[s.ga].personal_homework = [{ item_id: '', book_id: own.book_id, text: '5번' }]; });
    assert.deepEqual(s.row(sent, s.ga).personal_homework, [{ item_id: '', book_id: own.book_id, text: '5번' }]);
    assertResaveKeeps(s);
  });
});

describe('lesson record form: progress', () => {
  const books = [{ book_id: 'b1', name: '개념원리', from: '2026-09-01', to: '' }, { book_id: 'b2', name: '쎈', from: '2026-09-01', to: '' }];

  it('with several textbooks: one box each, blank ones left out', () => {
    const s = setup({ books });
    const [b1, b2] = s.load().progress_books.map((b) => b.book_id);
    const sent = s.save((f) => { assert.equal(f.session.by_book, true); f.session.book_texts[b2] = '유형 3'; });
    assert.deepEqual(sent.session.book_progress, [{ book_id: b2, text: '유형 3' }]);
    assert.deepEqual(form.initialForm(s.load()).session.book_texts, { [b1]: '', [b2]: '유형 3' });
    assertResaveKeeps(s);
  });

  it('a day written as one text stays one text', () => {
    const s = setup({ books });
    s.save((f) => { Object.assign(f.session, { by_book: false, progress: '1단원 전체' }); });
    const { session } = form.initialForm(s.load());
    assert.deepEqual([session.by_book, session.progress], [false, '1단원 전체']);
    assertResaveKeeps(s);
  });

  it('one student’s own progress; the same text as the class is not kept as their own', () => {
    const s = setup();
    const sent = s.save((f) => {
      f.session.progress = '2단원';
      Object.assign(f.students[s.ga], { progress_own: true, own_progress: ' 1단원 복습 ' });
      Object.assign(f.students[s.na], { progress_own: true, own_progress: '2단원 ' });
    });
    assert.deepEqual([s.row(sent, s.ga).progress, s.row(sent, s.na).progress_own], ['1단원 복습', '']);
    assert.deepEqual([s.ga, s.na, s.da].map((id) => s.lesson(id).progress), ['1단원 복습', '2단원', '2단원']);
    const v = form.initialForm(s.load()).students;
    assert.deepEqual([v[s.ga].progress_own, v[s.ga].own_progress, v[s.na].progress_own], [true, '1단원 복습', false]);
    assertResaveKeeps(s);
  });

  it('own textbooks (개별 교재): progress per book, not as one own text', () => {
    const s = setup();
    const [own] = s.api.saveStudentTextbooks({ student_id: s.ga, textbooks: [{ name: '쎈 B', class_id: s.classId }] }).textbooks;
    const sent = s.save((f) => { f.session.progress = '2단원'; f.students[s.ga].own_books[own.book_id] = ' 유형 12 '; });
    assert.deepEqual(s.row(sent, s.ga).own_book_progress, [{ book_id: own.book_id, text: '유형 12' }]);
    assert.equal('own_book_progress' in s.row(sent, s.na), false);
    assert.equal(s.lesson(s.ga).progress, '쎈 B: 유형 12');
    const v = form.initialForm(s.load()).students[s.ga];
    assert.deepEqual([v.progress_own, v.own_progress, v.own_books], [false, '', { [own.book_id]: '유형 12' }]);
    assertResaveKeeps(s);
  });
});

describe('lesson record form: what is sent', () => {
  it('a student added to the class after the form was built is not sent', () => {
    const s = setup();
    const state = form.initialForm(s.load());
    s.add('라');
    const data = s.load();
    assert.equal(data.students.length, 4);
    assert.deepEqual(form.savePayload(data, state).students.map((x) => x.student_id).sort(), [s.ga, s.na, s.da].sort());
  });

  it('the plan result is sent only on a day with a plan, and notes are kept', () => {
    const s = setup();
    assert.equal('plan_done_status' in form.savePayload(s.load(), form.initialForm(s.load())), false);
    s.api.saveClassPlan({ class_id: s.classId, period_type: '일간', period_key: DAY, title: '3단원 도입' });
    const sent = s.save((f) => {
      assert.equal(f.session.progress, '3단원 도입', 'a new day starts from the plan');
      f.plan_done = '일부';
      f.session.class_notice = '다음 주 시험';
      Object.assign(f.students[s.ga], { special_note: '질문 많음', student_notice: '교재 준비' });
    });
    assert.equal(sent.plan_done_status, '일부');
    const state = form.initialForm(s.load());
    assert.deepEqual([state.plan_done, state.session.class_notice, state.students[s.ga].special_note, state.students[s.ga].student_notice],
      ['일부', '다음 주 시험', '질문 많음', '교재 준비']);
    assertResaveKeeps(s);
  });
});
