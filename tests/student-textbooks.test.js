'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const LMS = require('../src/01_Service.js');
const { createMemoryStore } = require('./memory-store.js');

const TODAY = '2026-12-13';

/** A class with one class textbook and two students; 가 goes at their own pace. */
function setup() {
  const store = createMemoryStore({ today: TODAY });
  const api = LMS.createService(store);
  const cls = api.createClass({ class_name: 'A반', textbooks: [{ book_id: 'n1', name: '개념원리', from: '2026-09-01', to: '' }] });
  const other = api.createClass({ class_name: 'B반' });
  const [ga, na] = ['가', '나'].map((name) => {
    const s = api.createStudent({ name });
    api.assignStudentToClass({ student_id: s.student_id, class_id: cls.class_id, start_date: '2026-09-01' });
    return s.student_id;
  });
  const classId = cls.class_id;
  const classBook = LMS.classTextbooks(LMS.findById(store.readTable('Classes'), 'class_id', classId))[0].book_id;
  const save = (date, session, rows = {}) => api.saveTodaySession({
    lesson_date: date, class_id: classId, session,
    students: [ga, na].map((id) => Object.assign({ student_id: id, attendance: '출석' }, rows[id]))
  });
  const lesson = (date, sid) => api.getLessons(date, classId).find((l) => l.student_id === sid);
  const setBooks = (books, extra = {}) => api.saveStudentTextbooks(Object.assign({ student_id: ga, textbooks: books }, extra));
  const student = () => LMS.findById(store.readTable('Students'), 'student_id', ga);
  return { store, api, classId, otherId: other.class_id, classBook, ga, na, save, lesson, setBooks, student };
}

describe('a student’s own textbooks (개별 교재)', () => {
  it('saves books for one class or every class, with their units, and refuses an unknown class', () => {
    const s = setup();
    const saved = s.setBooks([
      { book_id: 'k1', name: '쎈 B', class_id: s.classId, from: '2026-12-01', to: '' },
      { book_id: 'k2', name: '블랙라벨', class_id: '', from: '', to: '' }
    ], { curriculum: [{ book_id: 'k1', title: '1. 다항식' }, { book_id: 'k1', title: '2. 방정식', completed: true }, { book_id: 'gone', title: 'x' }] });
    assert.deepEqual(saved.textbooks.map((b) => [b.name, b.class_id, b.class_name]), [['쎈 B', s.classId, 'A반'], ['블랙라벨', '', '']]);
    assert.ok(saved.textbooks.every((b) => /^TXB/.test(b.book_id)));
    assert.deepEqual(saved.curriculum.map((u) => [u.book_id, u.title, u.completed]), [
      [saved.textbooks[0].book_id, '1. 다항식', false], [saved.textbooks[0].book_id, '2. 방정식', true]
    ]);
    // Units left out keep the stored ones of the books still listed.
    const again = s.setBooks(saved.textbooks.slice(0, 1));
    assert.equal(again.curriculum.length, 2);
    assert.throws(() => s.setBooks([{ name: 'x', class_id: 'CLS_999' }]), /반을 찾을 수 없습니다/);
    assert.throws(() => s.setBooks([{ name: '' }]), /이름/);
  });

  it('대신: progress of the own books replaces the class progress for that student only', () => {
    const s = setup();
    const [book] = s.setBooks([{ name: '쎈 B', class_id: s.classId }]).textbooks;
    s.save('2026-12-01', { progress: '2단원' }, { [s.ga]: { own_book_progress: [{ book_id: book.book_id, text: '유형 12' }] } });
    const ga = s.lesson('2026-12-01', s.ga);
    assert.equal(ga.progress, '쎈 B: 유형 12');
    assert.equal(ga.progress_own, 'Y');
    assert.deepEqual(ga.book_progress.map((p) => p.text), ['유형 12']);
    assert.equal(s.lesson('2026-12-01', s.na).progress, '2단원');
    assert.equal(s.api.getClassSession('2026-12-01', s.classId).progress, '2단원');
    // A later class edit leaves the student's own progress alone.
    s.api.saveClassSession({ lesson_date: '2026-12-01', class_id: s.classId, progress: '3단원' });
    assert.equal(s.lesson('2026-12-01', s.ga).progress, '쎈 B: 유형 12');
    // Clearing every box follows the class again.
    s.save('2026-12-01', { progress: '3단원' }, { [s.ga]: { own_book_progress: [{ book_id: book.book_id, text: '' }] } });
    assert.equal(s.lesson('2026-12-01', s.ga).progress, '3단원');
    assert.equal(s.lesson('2026-12-01', s.ga).progress_own, '');
  });

  it('함께: the class progress is kept and the own books are added after it, also after a class edit', () => {
    const s = setup();
    const [book] = s.setBooks([{ name: '쎈 B', class_id: '' }], { class_books_too: 'Y' }).textbooks;
    s.save('2026-12-01', { progress: '2단원' }, { [s.ga]: { own_book_progress: [{ book_id: book.book_id, text: '유형 12' }] } });
    assert.equal(s.lesson('2026-12-01', s.ga).progress, '2단원 · 쎈 B: 유형 12');
    assert.equal(s.api.getClassSession('2026-12-01', s.classId).progress, '2단원');
    s.api.saveClassSession({ lesson_date: '2026-12-01', class_id: s.classId, book_progress: [{ book_id: s.classBook, text: '3단원' }] });
    const ga = s.lesson('2026-12-01', s.ga);
    assert.equal(ga.progress, '개념원리: 3단원 · 쎈 B: 유형 12');
    assert.deepEqual(ga.book_progress.map((p) => p.name), ['개념원리', '쎈 B']);
    assert.equal(s.lesson('2026-12-01', s.na).progress, '개념원리: 3단원');
  });

  it('the monthly summary keeps a line per own book next to the class progress', () => {
    const s = setup();
    const [book] = s.setBooks([{ name: '쎈 B', class_id: s.classId }], { class_books_too: 'Y' }).textbooks;
    s.save('2026-12-01', { progress: '1단원' }, { [s.ga]: { own_book_progress: [{ book_id: book.book_id, text: '유형 1' }] } });
    s.save('2026-12-03', { progress: '2단원' }, { [s.ga]: { own_book_progress: [{ book_id: book.book_id, text: '유형 5' }] } });
    const rows = s.api.getLessons('2026-12-01', s.classId).concat(s.api.getLessons('2026-12-03', s.classId)).filter((l) => l.student_id === s.ga);
    assert.equal(LMS.uniqProgress(rows), '1단원 → 2단원 · 쎈 B: 유형 1 → 유형 5');
  });

  it('the class day shows each student’s books with their last progress and units', () => {
    const s = setup();
    const [book] = s.setBooks([{ book_id: 'k', name: '쎈 B', class_id: s.classId, from: '2026-11-01' }],
      { curriculum: [{ book_id: 'k', title: '1. 다항식', completed: true }, { book_id: 'k', title: '2. 방정식' }] }).textbooks;
    s.save('2026-12-01', { progress: '2단원' }, { [s.ga]: { own_book_progress: [{ book_id: book.book_id, text: '유형 12' }] } });
    const day = s.api.getTodayClassSession('2026-12-03', s.classId);
    const ga = day.students.find((x) => x.student_id === s.ga);
    assert.deepEqual(ga.own_books.map((b) => [b.name, b.last && b.last.text, b.units.map((u) => u.title)]), [['쎈 B', '유형 12', ['1. 다항식', '2. 방정식']]]);
    assert.deepEqual(ga.own_homework_books.map((b) => b.name), ['쎈 B']);
    assert.deepEqual(day.students.find((x) => x.student_id === s.na).own_books, []);
    assert.deepEqual(day.homework_books.map((b) => b.name), ['개념원리']);
    // A book that starts later is not offered yet.
    assert.deepEqual(s.api.getTodayClassSession('2026-10-01', s.classId).students.find((x) => x.student_id === s.ga).own_books, []);
  });

  it('personal homework can use the student’s own book; class homework and other students cannot', () => {
    const s = setup();
    const [book] = s.setBooks([{ name: '쎈 B', class_id: s.classId }]).textbooks;
    s.save('2026-12-01', { progress: '2단원' }, {
      [s.ga]: { personal_homework: [{ book_id: book.book_id, text: '80~83쪽' }] }
    });
    const items = s.api.getSessionHomework('2026-12-01', s.classId).items;
    assert.deepEqual(items.map((it) => [it.student_id, it.title]), [[s.ga, '쎈 B: 80~83쪽']]);
    assert.match(s.lesson('2026-12-01', s.ga).homework, /쎈 B: 80~83쪽/);
    assert.throws(() => s.save('2026-12-01', {}, { [s.na]: { personal_homework: [{ book_id: book.book_id, text: 'x' }] } }), /교재 목록에 없습니다/);
    assert.throws(() => s.api.saveSessionHomework({ lesson_date: '2026-12-01', class_id: s.classId, items: [{ book_id: book.book_id, text: 'x' }] }), /교재 목록에 없습니다/);
  });

  it('renaming a book renames it in the student’s homework and progress', () => {
    const s = setup();
    const [book] = s.setBooks([{ name: '쎈 B', class_id: s.classId }]).textbooks;
    s.save('2026-12-01', { progress: '2단원' }, {
      [s.ga]: { own_book_progress: [{ book_id: book.book_id, text: '유형 12' }], personal_homework: [{ book_id: book.book_id, text: '80쪽' }] }
    });
    s.setBooks([Object.assign({}, book, { name: '쎈 B 개정' })]);
    const ga = s.lesson('2026-12-01', s.ga);
    assert.equal(ga.progress, '쎈 B 개정: 유형 12');
    assert.equal(ga.homework, '쎈 B 개정: 80쪽');
    // Deleting the book keeps what was recorded.
    s.setBooks([]);
    assert.equal(s.lesson('2026-12-01', s.ga).progress, '쎈 B 개정: 유형 12');
  });

  it('a different one-text progress sent on the lesson replaces the own books', () => {
    const s = setup();
    const [book] = s.setBooks([{ name: '쎈 B', class_id: s.classId }]).textbooks;
    s.save('2026-12-01', { progress: '2단원' }, { [s.ga]: { own_book_progress: [{ book_id: book.book_id, text: '유형 12' }] } });
    const before = s.lesson('2026-12-01', s.ga);
    s.api.updateLesson({ lesson_id: before.lesson_id, special_note: '잘함' });
    assert.equal(s.lesson('2026-12-01', s.ga).progress, '쎈 B: 유형 12');
    s.api.updateLesson({ lesson_id: before.lesson_id, own_book_progress: [{ book_id: book.book_id, text: '유형 13' }] });
    assert.equal(s.lesson('2026-12-01', s.ga).progress, '쎈 B: 유형 13');
    s.api.updateLesson({ lesson_id: before.lesson_id, progress: '총복습' });
    assert.deepEqual(s.lesson('2026-12-01', s.ga).own_book_progress, []);
  });

  it('books in use go along when the student moves to another class', () => {
    const s = setup();
    s.setBooks([{ name: '쎈 B', class_id: s.classId }, { name: '지난 책', class_id: s.classId, from: '2026-09-01', to: '2026-10-31' }, { name: '공통', class_id: '' }]);
    s.api.moveStudent({ student_id: s.ga, class_id: s.otherId, start_date: TODAY });
    assert.deepEqual(LMS.studentTextbooks(s.student()).map((b) => [b.name, b.class_id]), [['쎈 B', s.otherId], ['지난 책', s.classId], ['공통', '']]);
  });

  it('the assistant can set the books and write a day’s progress, both through proposals', () => {
    const s = setup();
    const preview = s.api.previewAgentAction('set_student_textbooks', {
      student_id: s.ga, class_books_too: false,
      textbooks: [{ name: '쎈 B', class_id: s.classId, units: [{ title: '1. 다항식' }] }]
    });
    assert.match(preview.text, /교재 추가 「쎈 B」/);
    assert.match(preview.text, /단원 1개/);
    const svc = { table: (n) => s.store.readTable(n), api: s.api };
    assert.equal(LMS.agentActions.apply(svc, 'set_student_textbooks', preview.args).ok, true);
    const [book] = LMS.studentTextbooks(s.student());
    assert.throws(() => s.api.previewAgentAction('set_student_textbooks', { student_id: s.ga, textbooks: [{ book_id: 'TXB_999', name: 'x' }] }), /찾을 수 없습니다/);

    s.save('2026-12-01', { progress: '2단원' });
    const lessonId = s.lesson('2026-12-01', s.ga).lesson_id;
    const p = s.api.previewAgentAction('save_own_book_progress', { lesson_id: lessonId, own_book_progress: [{ book_id: book.book_id, text: '유형 3' }] });
    assert.match(p.text, /반 진도 대신/);
    assert.equal(LMS.agentActions.apply(svc, 'save_own_book_progress', p.args).ok, true);
    assert.equal(s.lesson('2026-12-01', s.ga).progress, '쎈 B: 유형 3');
    assert.throws(() => s.api.previewAgentAction('save_own_book_progress', { lesson_id: lessonId, own_book_progress: [{ book_id: 'TXB_999', text: 'x' }] }), /교재 목록에 없습니다/);
  });
});
