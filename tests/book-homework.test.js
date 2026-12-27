'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const LMS = require('../src/01_Service.js');
const { createMemoryStore } = require('./memory-store.js');

const TODAY = '2026-12-13';
const DAY = '2026-12-01';
const NEXT = '2026-12-08';
const A = 'TXB_000001';
const B = 'TXB_000002';
const h = (book_id, text, item_id) => Object.assign({ book_id, text }, item_id ? { item_id } : {});

/** A Tuesday class using 개념원리 and 쎈, with two students. */
function setup() {
  const store = createMemoryStore({ today: TODAY });
  const api = LMS.createService(store);
  const { class_id: classId } = api.createClass({
    class_name: 'A반', weekday: '화',
    textbooks: [{ book_id: 'n1', name: '개념원리', from: '2026-09-01', to: '' }, { book_id: 'n2', name: '쎈', from: '2026-09-01', to: '' }]
  });
  const students = ['가', '나'].map((name) => {
    const s = api.createStudent({ name });
    api.assignStudentToClass({ student_id: s.student_id, class_id: classId, start_date: '2026-09-01' });
    return s.student_id;
  });
  const save = (date, homework, extra = {}) => api.saveTodaySession(Object.assign({
    lesson_date: date, class_id: classId, session: extra.session || {}, homework_items: homework,
    students: students.map((id) => Object.assign({ student_id: id, attendance: '출석' }, (extra.rows || {})[id]))
  }, extra.prior ? { prior: extra.prior } : {}));
  const items = (date = DAY) => api.getSessionHomework(date, classId).items;
  return {
    store, api, classId, students, save, items,
    lines: (date) => items(date).map((it) => [it.book_id, it.title]),
    check: (item, status, student = students[0]) => api.saveHomeworkChecks({
      lesson_date: DAY, class_id: classId, checks: [{ student_id: student, item_id: item.item_id, status }]
    }),
    grades: () => Object.fromEntries(api.getSessionHomework(DAY, classId).checks.map((c) => [items().find((it) => it.item_id === c.item_id).title, c.status])),
    lesson: (date, student = students[0]) => api.getLessons(date, classId).find((l) => l.student_id === student)
  };
}

describe('homework per textbook', () => {
  it('stores the textbook and the typed text; titles, lesson text and reports carry the name', () => {
    const t = setup();
    t.save(DAY, [h(A, '10쪽'), h(B, ' 80~83쪽\n짝수 '), h('', '오답노트')], { session: { book_progress: [{ book_id: B, text: '유형 3' }] } });
    assert.deepEqual(t.items().map((it) => [it.book_id, it.book_name, it.text]), [[A, '개념원리', '10쪽'], [B, '쎈', '80~83쪽 짝수'], ['', '', '오답노트']]);
    assert.equal(t.lesson(DAY).homework, '개념원리: 10쪽\n쎈: 80~83쪽 짝수\n오답노트');
    assert.match(t.api.generateDailyReport(t.lesson(DAY).lesson_id).text, /쎈: 80~83쪽 짝수/);
    const day = t.api.getTodayClassSession(DAY, t.classId);
    assert.deepEqual(day.homework_books, [
      { book_id: A, name: '개념원리', from: '2026-09-01', to: '' },
      { book_id: B, name: '쎈', from: '2026-09-01', to: '' }
    ]);
  });

  it('opening and saving the day again keeps textbooks, ids and grades, personal homework included', () => {
    const t = setup();
    const rows = (personal) => ({ [t.students[0]]: { personal_homework: personal } });
    t.save(DAY, [h(A, '10쪽'), h(B, '10쪽')], { rows: rows([h(B, '보충')]) });
    const before = t.items();
    before.forEach((it) => t.check(it, 'B'));
    const form = (it) => h(it.book_id, it.text, it.item_id);
    t.save(DAY, before.filter((it) => it.scope === 'class').map(form), { rows: rows(before.filter((it) => it.scope === 'student').map(form)) });
    assert.deepEqual(t.items().map((it) => [it.item_id, it.book_id, it.title]), before.map((it) => [it.item_id, it.book_id, it.title]));
    assert.deepEqual(t.grades(), { '개념원리: 10쪽': 'B', '쎈: 10쪽': 'B', '쎈: 보충': 'B' });
    assert.deepEqual(t.lesson(DAY).homework.split('\n').sort(), ['개념원리: 10쪽', '쎈: 10쪽', '쎈: 보충']);
  });

  it('removing or replacing one book’s line never moves its grade to another book', () => {
    const t = setup();
    t.save(DAY, [h(A, '10쪽'), h(B, '80쪽')]);
    t.check(t.items()[0], 'A');
    t.check(t.items()[1], 'C');
    t.api.saveSessionHomework({ lesson_date: DAY, class_id: t.classId, items: [h(B, '81쪽'), h('', '프린트')] });
    assert.deepEqual(t.grades(), { '쎈: 81쪽': 'C' }, 'edited line keeps its grade; 개념원리’s grade is gone with its line');
  });

  it('a line sent as text keeps the textbook of the same stored title; a new one is 교재 외', () => {
    const t = setup();
    t.save(DAY, [h(B, '80쪽')]);
    t.api.saveSessionHomework({ lesson_date: DAY, class_id: t.classId, titles: ['쎈: 80쪽', '프린트'] });
    assert.deepEqual(t.lines(), [[B, '쎈: 80쪽'], ['', '프린트']]);
    t.api.updateLesson(Object.assign({}, t.lesson(DAY), { special_note: '지각' }));
    t.api.updateLessonAttendance({ lesson_id: t.lesson(DAY).lesson_id, attendance: '결석' });
    assert.deepEqual(t.lines(), [[B, '쎈: 80쪽'], ['', '프린트']]);
  });

  it('reads and re-saves homework stored before textbooks unchanged', () => {
    const t = setup();
    t.store.writeTable('HomeworkItems', [{ item_id: 'HWI_9', lesson_date: DAY, class_id: t.classId, title: '쎈 80쪽', sort_order: 0, student_id: '' }]);
    const [old] = t.items();
    assert.deepEqual([old.book_id, old.text, old.title], ['', '쎈 80쪽', '쎈 80쪽']);
    t.save(DAY, [h(old.book_id, old.text, old.item_id)]);
    assert.deepEqual(t.items().map((it) => [it.item_id, it.title]), [['HWI_9', '쎈 80쪽']]);
  });

  it('refuses a textbook the class does not have, before anything is written', () => {
    const t = setup();
    assert.throws(() => t.save(DAY, [h('TXB_999', '1쪽')], { session: { progress: '1단원' } }), /교재 목록에 없습니다/);
    assert.throws(() => t.save(DAY, [], { rows: { [t.students[0]]: { personal_homework: [h('TXB_999', '1쪽')] } } }), /교재 목록에 없습니다/);
    assert.deepEqual(t.items(), []);
    assert.equal(t.lesson(DAY), undefined);
  });

  it('homework of a textbook deleted from the class stays readable and can be saved again', () => {
    const t = setup();
    t.save(DAY, [h(A, '10쪽'), h(B, '80쪽')]);
    const books = t.api.getClass(t.classId).textbooks;
    t.api.updateClass({ class_id: t.classId, class_name: 'A반', textbooks: books.filter((b) => b.book_id !== B) });
    assert.deepEqual(t.api.getTodayClassSession(DAY, t.classId).homework_books.map((b) => b.name), ['개념원리', '쎈']);
    t.save(DAY, t.items().map((it) => h(it.book_id, it.text, it.item_id)));
    assert.deepEqual(t.lines(), [[A, '개념원리: 10쪽'], [B, '쎈: 80쪽']]);
    assert.throws(() => t.save(NEXT, [h(B, '1쪽')]), /교재 목록에 없습니다/);
  });

  it('a line sent as text without its textbook name keeps that textbook and its grade', () => {
    const t = setup();
    t.save(DAY, [h(B, '80쪽'), h('', '프린트')]);
    t.items().forEach((it) => t.check(it, 'B'));
    t.api.saveSessionHomework({ lesson_date: DAY, class_id: t.classId, titles: ['80쪽', '프린트'] });
    assert.deepEqual(t.lines(), [[B, '쎈: 80쪽'], ['', '프린트']]);
    assert.deepEqual(t.grades(), { '쎈: 80쪽': 'B', '프린트': 'B' });
    const proposal = t.api.previewAgentAction('save_session_homework', { class_id: t.classId, lesson_date: DAY, titles: ['80쪽', '복습'] });
    assert.deepEqual(proposal.args.items, [h(B, '80쪽'), h('', '복습')]);
    assert.doesNotMatch(proposal.text, /삭제/);
  });

  it('a text two textbooks share stays 교재 외, as the book is unclear', () => {
    const t = setup();
    t.save(DAY, [h(A, '10쪽'), h(B, '10쪽')]);
    assert.deepEqual(t.api.saveSessionHomework({ lesson_date: DAY, class_id: t.classId, titles: ['10쪽'] }).items.map((it) => [it.book_id, it.title]), [['', '10쪽']]);
  });

  it('the same page of two books can only be checked by title when it is clear which one is meant', () => {
    const t = setup();
    t.save(DAY, [h(A, '10쪽'), h(B, '10쪽'), h('', '프린트'), h('', '프린트')]);
    const check = (title) => t.api.saveHomeworkChecks({ lesson_date: DAY, class_id: t.classId, checks: [{ student_id: t.students[0], title, status: 'A' }] });
    check('쎈: 10쪽');
    assert.deepEqual(t.grades(), { '쎈: 10쪽': 'A' });
    assert.throws(() => check('프린트'), /여러 개입니다/);
  });

  it('same-named past and current books keep checks on the original book_id without item_id', () => {
    const store = createMemoryStore({ today: TODAY });
    const api = LMS.createService(store);
    const cls = api.createClass({
      class_name: 'A반', weekday: '화',
      textbooks: [
        { book_id: 'n1', name: 'A', from: '2026-09-01', to: '2026-11-30' },
        { book_id: 'n2', name: 'A', from: '2026-12-01', to: '' }
      ]
    });
    const past = cls.textbooks[0].book_id;
    const current = cls.textbooks[1].book_id;
    const { student_id: sid } = api.createStudent({ name: '가' });
    api.assignStudentToClass({ student_id: sid, class_id: cls.class_id, start_date: '2026-09-01' });
    const save = (items) => api.saveTodaySession({
      lesson_date: DAY, class_id: cls.class_id, session: {}, homework_items: items,
      students: [{ student_id: sid, attendance: '출석' }]
    });
    save([h(past, '10쪽'), h(current, '10쪽')]);
    const before = api.getSessionHomework(DAY, cls.class_id).items;
    assert.deepEqual(before.map((it) => it.book_id), [past, current]);
    api.saveHomeworkChecks({
      lesson_date: DAY, class_id: cls.class_id,
      checks: [
        { student_id: sid, item_id: before[0].item_id, status: 'B' },
        { student_id: sid, item_id: before[1].item_id, status: 'A' }
      ]
    });
    save([h(past, '10쪽'), h(current, '10쪽')]);
    const after = api.getSessionHomework(DAY, cls.class_id);
    assert.deepEqual(after.items.map((it) => [it.item_id, it.book_id]), before.map((it) => [it.item_id, it.book_id]));
    const byBook = Object.fromEntries(after.checks.map((c) => {
      const it = after.items.find((row) => row.item_id === c.item_id);
      return [it.book_id, c.status];
    }));
    assert.deepEqual(byBook, { [past]: 'B', [current]: 'A' });
  });

  it('a titles round-trip of same-named books keeps both book_id rows and their checks', () => {
    const store = createMemoryStore({ today: TODAY });
    const api = LMS.createService(store);
    const cls = api.createClass({
      class_name: 'A반', weekday: '화',
      textbooks: [
        { book_id: 'n1', name: 'A', from: '2026-09-01', to: '2026-11-30' },
        { book_id: 'n2', name: 'A', from: '2026-12-01', to: '' }
      ]
    });
    const past = cls.textbooks[0].book_id;
    const current = cls.textbooks[1].book_id;
    const { student_id: sid } = api.createStudent({ name: '가' });
    api.assignStudentToClass({ student_id: sid, class_id: cls.class_id, start_date: '2026-09-01' });
    api.saveTodaySession({
      lesson_date: DAY, class_id: cls.class_id, session: {},
      homework_items: [h(past, '10쪽'), h(current, '10쪽')],
      students: [{ student_id: sid, attendance: '출석' }]
    });
    const before = api.getSessionHomework(DAY, cls.class_id);
    api.saveHomeworkChecks({
      lesson_date: DAY, class_id: cls.class_id,
      checks: [
        { student_id: sid, item_id: before.items[0].item_id, status: 'B' },
        { student_id: sid, item_id: before.items[1].item_id, status: 'A' }
      ]
    });
    api.saveSessionHomework({ lesson_date: DAY, class_id: cls.class_id, titles: ['A: 10쪽', 'A: 10쪽'] });
    const after = api.getSessionHomework(DAY, cls.class_id);
    assert.deepEqual(after.items.map((it) => [it.item_id, it.book_id]), before.items.map((it) => [it.item_id, it.book_id]));
    assert.deepEqual(Object.fromEntries(after.checks.map((c) => [c.item_id, c.status])), {
      [before.items[0].item_id]: 'B', [before.items[1].item_id]: 'A'
    });
    assert.throws(
      () => api.saveSessionHomework({ lesson_date: DAY, class_id: cls.class_id, titles: ['A: 10쪽'] }),
      /여러 개입니다/
    );
    assert.deepEqual(api.getSessionHomework(DAY, cls.class_id).items.map((it) => it.book_id), [past, current]);
  });

  it('a student’s own title keeps their item’s textbook when same-named class homework has that title too', () => {
    const store = createMemoryStore({ today: TODAY });
    const api = LMS.createService(store);
    const cls = api.createClass({
      class_name: 'A반', weekday: '화',
      textbooks: [
        { book_id: 'n1', name: 'A', from: '2026-09-01', to: '2026-11-30' },
        { book_id: 'n2', name: 'A', from: '2026-12-01', to: '' }
      ]
    });
    const [past, current] = cls.textbooks.map((b) => b.book_id);
    const { student_id: sid } = api.createStudent({ name: '가' });
    api.assignStudentToClass({ student_id: sid, class_id: cls.class_id, start_date: '2026-09-01' });
    const day = { lesson_date: DAY, class_id: cls.class_id };
    api.saveSessionHomework({ ...day, items: [h(past, '10쪽'), h(current, '10쪽')] });
    const [own] = api.saveStudentHomeworkItems({ ...day, student_id: sid, items: [h(current, '10쪽')] }).items;
    api.saveHomeworkChecks({ ...day, checks: [{ student_id: sid, item_id: own.item_id, status: 'B' }] });
    for (const title of ['A: 10쪽', '10쪽']) {
      const saved = api.saveStudentHomeworkItems({ ...day, student_id: sid, titles: [title] }).items;
      assert.deepEqual(saved.map((it) => [it.item_id, it.book_id]), [[own.item_id, current]], title);
    }
    assert.equal(api.getSessionHomework(DAY, cls.class_id).checks.find((c) => c.item_id === own.item_id).status, 'B');
  });

  it('update_lesson can change a textbook homework line without dropping its checks', () => {
    const t = setup();
    t.save(DAY, [h(B, '80쪽')]);
    const item = t.items()[0];
    t.check(item, 'A');
    const lesson = t.lesson(DAY);
    t.api.updateLesson({ lesson_id: lesson.lesson_id, homework: '쎈: 81쪽' });
    assert.deepEqual(t.items().map((it) => [it.item_id, it.book_id, it.text, it.title]), [[item.item_id, B, '81쪽', '쎈: 81쪽']]);
    assert.deepEqual(t.grades(), { '쎈: 81쪽': 'A' });
    t.api.updateLesson({ lesson_id: t.lesson(DAY).lesson_id, homework: '82쪽' });
    assert.deepEqual(t.items().map((it) => [it.item_id, it.book_id, it.text]), [[item.item_id, B, '82쪽']]);
    assert.equal(t.api.getSessionHomework(DAY, t.classId).checks[0].status, 'A');
    t.save(DAY, [h(A, '10쪽'), h(B, '82쪽')]);
    t.items().forEach((it) => t.check(it, 'B'));
    assert.throws(
      () => t.api.updateLesson({ lesson_id: t.lesson(DAY).lesson_id, homework: '쎈: 82쪽' }),
      /숙제 확인이 지워집니다/
    );
    assert.deepEqual(t.items().map((it) => it.book_id), [A, B]);
    assert.equal(t.api.getSessionHomework(DAY, t.classId).checks.length, 2);
  });
});

describe('renaming a textbook', () => {
  const rename = (t, extra = {}) => t.api.updateClass(Object.assign({
    class_id: t.classId,
    class_name: 'A반',
    textbooks: t.api.getClass(t.classId).textbooks.map((b) => (b.book_id === B ? Object.assign({}, b, { name: '쎈 중2-1' }) : b))
  }, extra));

  it('updates past progress, homework and the class progress; grades stay', () => {
    const t = setup();
    t.save(DAY, [h(B, '80쪽'), h('', '쎈 오답')], {
      session: { book_progress: [{ book_id: A, text: '2단원' }, { book_id: B, text: '유형 3' }] },
      rows: { [t.students[1]]: { progress_own: 'Y', progress: '쎈: 혼자 복습' } }
    });
    t.check(t.items()[0], 'C');
    const returned = rename(t);
    assert.equal(returned.current_progress, '개념원리: 2단원 · 쎈 중2-1: 유형 3');
    assert.equal(t.api.getClass(t.classId).current_progress, returned.current_progress);
    assert.equal(t.api.getClassSession(DAY, t.classId).progress, '개념원리: 2단원 · 쎈 중2-1: 유형 3');
    assert.equal(t.lesson(DAY).progress, '개념원리: 2단원 · 쎈 중2-1: 유형 3');
    assert.equal(t.lesson(DAY, t.students[1]).progress, '쎈: 혼자 복습', 'a student’s own text is the teacher’s');
    assert.equal(t.lesson(DAY).homework, '쎈 중2-1: 80쪽\n쎈 오답');
    assert.deepEqual(t.grades(), { '쎈 중2-1: 80쪽': 'C' });
  });

  it('keeps a class progress typed by hand, also when the form sends it along', () => {
    const t = setup();
    t.save(DAY, [], { session: { book_progress: [{ book_id: B, text: '유형 3' }] } });
    assert.equal(rename(t, { current_progress: '시험 대비 중' }).current_progress, '시험 대비 중');
  });

  it('the class form sends the old progress with the new name: the progress still follows', () => {
    const t = setup();
    t.save(DAY, [], { session: { book_progress: [{ book_id: B, text: '유형 3' }] } });
    assert.equal(rename(t, { current_progress: '쎈: 유형 3' }).current_progress, '쎈 중2-1: 유형 3');
  });
});

describe('AI homework proposals with textbooks', () => {
  const propose = (t, args) => t.api.previewAgentAction('save_session_homework', args);

  it('proposes textbook lines, accepts titles, and refuses both at once', () => {
    const t = setup();
    t.save(DAY, [h(B, '80쪽')]);
    const base = { class_id: t.classId, lesson_date: DAY };
    const proposal = propose(t, Object.assign({ items: [h(A, '10쪽'), h('', '프린트')] }, base));
    assert.deepEqual(proposal.args.items, [h(A, '10쪽'), h('', '프린트')]);
    assert.match(proposal.text, /\[쎈: 80쪽\] → \[개념원리: 10쪽 \/ 프린트\]/);
    assert.deepEqual(propose(t, Object.assign({ titles: ['쎈: 80쪽', '프린트'] }, base)).args.items, [h(B, '80쪽'), h('', '프린트')]);
    assert.throws(() => propose(t, Object.assign({ titles: ['쎈: 80쪽'] }, base)), /같습니다/);
    assert.throws(() => propose(t, Object.assign({ titles: ['a'], items: [] }, base)), /하나만/);
  });

  it('warns about exactly the grades the save drops', () => {
    const t = setup();
    t.save(DAY, [h(A, '10쪽'), h(B, '80쪽')]);
    t.items().forEach((it) => t.check(it, 'A'));
    const args = { class_id: t.classId, lesson_date: DAY, items: [h(B, '81쪽')] };
    assert.match(propose(t, args).text, /숙제 체크 1건 삭제/);
    t.api.saveSessionHomework(args);
    assert.deepEqual(t.grades(), { '쎈: 81쪽': 'A' });
  });
});
