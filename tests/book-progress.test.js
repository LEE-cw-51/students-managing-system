'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const LMS = require('../src/01_Service.js');
const { createMemoryStore } = require('./memory-store.js');

const TODAY = '2026-12-13';
const A = 'TXB_000001';
const B = 'TXB_000002';

/** A class using 개념원리 and 쎈 (or the given books), with two students. */
function setup(options = {}) {
  const store = createMemoryStore({ today: TODAY });
  const api = LMS.createService(store);
  const cls = api.createClass({
    class_name: 'A반',
    textbooks: options.textbooks || [{ book_id: 'n1', name: '개념원리', from: '2026-09-01', to: '' }, { book_id: 'n2', name: '쎈', from: '2026-09-01', to: '' }],
    curriculum: options.curriculum || []
  });
  const students = ['가', '나'].map((name) => {
    const s = api.createStudent({ name });
    api.assignStudentToClass({ student_id: s.student_id, class_id: cls.class_id, start_date: '2026-09-01' });
    return s.student_id;
  });
  const classId = cls.class_id;
  const save = (date, session, rows = {}) => api.saveTodaySession({
    lesson_date: date, class_id: classId, session,
    students: students.map((id) => Object.assign({ student_id: id, attendance: '출석' }, rows[id]))
  });
  return {
    store, api, cls, classId, students, save,
    day: (date) => api.getTodayClassSession(date, classId),
    current: () => LMS.findById(store.readTable('Classes'), 'class_id', classId).current_progress
  };
}
const p = (book_id, text) => ({ book_id, text });
const texts = (list) => list.map((x) => [x.book_id, x.text]);

describe('progress per textbook', () => {
  it('stores the list, derives the one-line progress and copies both to the students', () => {
    const { api, classId, save } = setup();
    save('2026-12-01', { book_progress: [p(B, '유형 3'), p(A, '2단원\n예제')] });
    const ses = api.getClassSession('2026-12-01', classId);
    assert.equal(ses.progress, '개념원리: 2단원 예제 · 쎈: 유형 3');
    assert.deepEqual(ses.book_progress.map((x) => x.name), ['개념원리', '쎈']);
    api.getLessons('2026-12-01', classId).forEach((l) => {
      assert.equal(l.progress, ses.progress);
      assert.deepEqual(l.book_progress, ses.book_progress);
    });
  });

  it('an attendance-only edit keeps it; a different text replaces it everywhere', () => {
    const { api, classId, save } = setup();
    save('2026-12-01', { book_progress: [p(A, '2단원')] });
    const lesson = api.getLessons('2026-12-01', classId)[0];
    api.updateLessonAttendance({ lesson_id: lesson.lesson_id, attendance: '결석' });
    api.updateLesson(Object.assign({}, lesson, { special_note: '지각' }));
    api.saveClassSession({ lesson_date: '2026-12-01', class_id: classId, memo: '메모' });
    assert.deepEqual(texts(api.getClassSession('2026-12-01', classId).book_progress), [[A, '2단원']]);
    api.getLessons('2026-12-01', classId).forEach((l) => assert.deepEqual(texts(l.book_progress), [[A, '2단원']]));

    api.saveClassSession({ lesson_date: '2026-12-01', class_id: classId, progress: '총복습' });
    assert.deepEqual(api.getClassSession('2026-12-01', classId).book_progress, []);
    api.getLessons('2026-12-01', classId).forEach((l) => {
      assert.equal(l.progress, '총복습');
      assert.deepEqual(l.book_progress, []);
    });
  });

  it('clearing every book clears the progress', () => {
    const { api, classId, save } = setup();
    save('2026-12-01', { book_progress: [p(A, '2단원')] });
    save('2026-12-01', { book_progress: [p(A, ' ')] });
    assert.equal(api.getClassSession('2026-12-01', classId).progress, '');
    assert.equal(api.getLessons('2026-12-01', classId)[0].progress, '');
  });

  it('refuses another class’s book, a repeated book and two kinds of progress', () => {
    const { save } = setup();
    assert.throws(() => save('2026-12-01', { book_progress: [p('TXB_000099', 'x')] }), /교재 목록에 없습니다/);
    assert.throws(() => save('2026-12-01', { book_progress: [p(A, 'x'), p(A, 'y')] }), /두 번/);
    assert.throws(() => save('2026-12-01', { progress: '다른 글', book_progress: [p(A, 'x')] }), /하나만/);
  });

  it('a student’s own progress stays one text, and equal text follows the class again', () => {
    const { api, classId, students, save } = setup();
    const [one, two] = students;
    const row = (id) => api.getLessons('2026-12-01', classId).find((l) => l.student_id === id);
    save('2026-12-01', { book_progress: [p(A, '2단원')] }, { [one]: { progress_own: 'Y', progress: '1단원 보충' } });
    assert.equal(row(one).progress, '1단원 보충');
    assert.deepEqual(LMS.bookProgressList(row(one).book_progress), []);
    assert.deepEqual(texts(row(two).book_progress), [[A, '2단원']]);
    save('2026-12-01', { book_progress: [p(A, '3단원')] }, { [one]: { progress_own: 'Y', progress: '개념원리: 3단원' } });
    assert.equal(row(one).progress_own, '');
    assert.deepEqual(texts(row(one).book_progress), [[A, '3단원']]);
  });

  it('a record keeps a book that was later deleted from the class', () => {
    const { api, cls, classId, save, day } = setup();
    save('2026-12-01', { book_progress: [p(A, '2단원'), p(B, '유형 3')] });
    api.updateClass(Object.assign({}, cls, { textbooks: [cls.textbooks[0]] }));
    assert.deepEqual(day('2026-12-01').progress_books.map((b) => b.name), ['개념원리', '쎈']);
    assert.deepEqual(day('2026-12-08').progress_books.map((b) => b.name), ['개념원리']);
    save('2026-12-01', { book_progress: [p(A, '2단원'), p(B, '유형 4')] });
    assert.equal(api.getClassSession('2026-12-01', classId).progress, '개념원리: 2단원 · 쎈: 유형 4');
  });

  it('reads a list stored as a JSON string', () => {
    assert.equal(LMS.bookProgressText(JSON.stringify([{ book_id: A, name: '쎈', text: '1' }])), '쎈: 1');
  });
});

describe('the today screen', () => {
  it('gives the books of that day, each with its own last progress', () => {
    const { save, day } = setup({ textbooks: [
      { book_id: 'n1', name: '개념원리', from: '2026-09-01', to: '' },
      { book_id: 'n2', name: '쎈', from: '2026-09-01', to: '2026-12-05' },
      { book_id: 'n3', name: '블랙라벨', from: '2026-12-06', to: '' }
    ] });
    save('2026-12-01', { book_progress: [p(A, '2단원'), p(B, '유형 3')] });
    save('2026-12-03', { book_progress: [p(A, '3단원')] });
    assert.deepEqual(day('2026-12-04').progress_books.map((b) => [b.name, b.last]), [
      ['개념원리', { date: '2026-12-03', text: '3단원' }], ['쎈', { date: '2026-12-01', text: '유형 3' }]
    ]);
    assert.deepEqual(day('2026-12-08').progress_books.map((b) => b.name), ['개념원리', '블랙라벨']);
    assert.equal(day('2026-12-08').last_progress.by_book, true);
  });

  it('an older one-text record survives an unchanged save', () => {
    const { api, classId, save, day } = setup();
    save('2026-12-01', { progress: '예전 진도' });
    assert.deepEqual(day('2026-12-01').session.book_progress, []);
    save('2026-12-01', { progress: day('2026-12-01').session.progress, book_progress: [] });
    assert.equal(api.getClassSession('2026-12-01', classId).progress, '예전 진도');
  });

  it('splits a daily plan by book only when its units are linked to books', () => {
    const units = [{ unit_id: 'u1', book_id: A, title: '다항식' }, { unit_id: 'u2', book_id: B, title: '유형 1' }, { unit_id: 'u3', book_id: '', title: '기타' }];
    assert.deepEqual(LMS.planProgressByBook({ title: '다항식 (1/2)', unit_ids: ['u1'] }, units), { [A]: '다항식 (1/2)' });
    assert.deepEqual(LMS.planProgressByBook({ title: '둘 다', unit_ids: ['u1', 'u2'] }, units), { [A]: '다항식', [B]: '유형 1' });
    assert.deepEqual(LMS.planProgressByBook({ title: '섞임', unit_ids: ['u1', 'u3'] }, units), {});
    assert.deepEqual(LMS.planProgressByBook(null, units), {});
  });
});

describe('class progress from sessions', () => {
  it('keeps the latest of each book, also when an older session is edited or cleared', () => {
    const { save, current } = setup();
    save('2026-12-01', { book_progress: [p(A, '1단원'), p(B, '유형 1')] });
    save('2026-12-03', { book_progress: [p(A, '2단원')] });
    save('2026-12-08', { book_progress: [p(A, '3단원')] });
    assert.equal(current(), '개념원리: 3단원 · 쎈: 유형 1');
    save('2026-12-01', { book_progress: [p(A, '1단원'), p(B, '유형 2')] });
    assert.equal(current(), '개념원리: 3단원 · 쎈: 유형 2');
    save('2026-12-08', { book_progress: [] });
    assert.equal(current(), '개념원리: 2단원 · 쎈: 유형 2');
  });

  it('an older session never overwrites progress typed by hand', () => {
    const { api, classId, save, current } = setup();
    save('2026-12-01', { book_progress: [p(B, '유형 1')] });
    save('2026-12-03', { book_progress: [p(A, '2단원')] });
    api.updateClass({ class_id: classId, class_name: 'A반', current_progress: '직접 입력' });
    save('2026-12-01', { book_progress: [p(B, '유형 9')] });
    assert.equal(current(), '직접 입력');
  });
});

describe('monthly progress summary', () => {
  const row = (d, progress, list) => ({ lesson_date: d, progress, book_progress: list });
  const e = (id, name, text) => ({ book_id: id, name, text });

  it('is unchanged for one-text rows', () => {
    assert.equal(LMS.uniqProgress([row('2026-12-03', '나'), row('2026-12-01', '가'), row('2026-12-02', '가')]), '가 → 나');
  });

  it('follows each book on its own and keeps one-text rows apart', () => {
    assert.equal(LMS.uniqProgress([
      row('2026-12-01', '가'),
      row('2026-12-02', 'x', [e(A, '개념', '1'), e(B, '쎈', 'a')]),
      row('2026-12-03', 'x', [e(A, '개념원리', '2'), e(B, '쎈', 'a')])
    ]), '가 · 개념원리: 1 → 2 · 쎈: a');
  });
});

describe('reports', () => {
  it('daily and monthly reports name each book', () => {
    const s = setup();
    s.save('2026-12-01', { book_progress: [p(A, '2단원'), p(B, '유형 3')] });
    s.save('2026-12-03', { book_progress: [p(A, '3단원')] });
    const lesson = s.api.getLessons('2026-12-01', s.classId)[0];
    assert.match(LMS.buildDailyReport(lesson, { name: '가' }, {}), /3\. 학습 진도: 개념원리: 2단원 · 쎈: 유형 3\n/);
    const month = s.api.getMonthlyReportContext(s.students[0], 2026, 12);
    assert.match(JSON.stringify(month), /학습 진도는 개념원리: 2단원 → 3단원 · 쎈: 유형 3까지 진행했습니다\./);
  });
});

describe('save_class_session with book_progress', () => {
  const action = LMS.agentActions.get('save_class_session');
  const svcOf = (s) => ({ api: s.api, table: (name) => s.store.readTable(name) });

  it('merges the sent books into the day, and applying the approved args twice is the same', () => {
    const s = setup();
    s.save('2026-12-01', { book_progress: [p(A, '2단원'), p(B, '유형 3')] });
    const svc = svcOf(s);
    const args = (list) => ({ class_id: s.classId, lesson_date: '2026-12-01', book_progress: list });
    const preview = action.preview(svc, args([p(B, '')]));
    assert.match(preview.text, /쎈: 유형 3 → 개념원리: 2단원/);
    assert.equal(preview.args.progress, undefined);
    assert.deepEqual(action.preview(svc, preview.args).args, preview.args);
    action.run(svc, preview.args);
    assert.equal(action.verify(svc, preview.args).ok, true);
    assert.equal(s.api.getClassSession('2026-12-01', s.classId).progress, '개념원리: 2단원');
    assert.throws(() => action.preview(svc, args([p(A, '2단원')])), /바뀌는 내용이 없습니다/);
    assert.throws(() => action.preview(svc, Object.assign(args([p(A, 'x')]), { progress: 'y' })), /하나만/);
    assert.equal(action.parameters.properties.book_progress.maxItems, LMS.MAX_TEXTBOOKS);
  });

  it('keeps another book edited while the proposal was waiting', () => {
    const s = setup();
    s.save('2026-12-01', { book_progress: [p(A, '2단원')] });
    const svc = svcOf(s);
    const { args } = action.preview(svc, { class_id: s.classId, lesson_date: '2026-12-01', book_progress: [p(B, '유형 3')] });
    s.save('2026-12-01', { book_progress: [p(A, '3단원')] });
    assert.equal(LMS.agentActions.apply(svc, 'save_class_session', args).ok, true);
    assert.equal(s.api.getClassSession('2026-12-01', s.classId).progress, '개념원리: 3단원 · 쎈: 유형 3');
  });

  it('asks for progress when the class uses one book', () => {
    const s = setup({ textbooks: [{ book_id: 'n1', name: '쎈', from: '', to: '' }] });
    assert.throws(() => action.preview(svcOf(s), { class_id: s.classId, lesson_date: '2026-12-01', book_progress: [p(A, 'x')] }), /progress로/);
  });
});
