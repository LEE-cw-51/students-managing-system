'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const LMS = require('../src/01_Service.js');
const { createMemoryStore } = require('./memory-store.js');

const MONTH = { start: '2026-09-01', end: '2026-09-30' };
const GIVEN = '2026-09-21'; // Monday: homework is given
const CHECKED = '2026-09-23'; // Wednesday: it is checked

/** A 월/수 class with two students and two homework items given on GIVEN. */
function setup() {
  const store = createMemoryStore({ today: CHECKED, now: CHECKED + 'T09:00:00' });
  const api = LMS.createService(store);
  api.ensureSchema();
  const cls = api.createClass({ class_name: 'A반', weekday: '월/수', start_time: '18:00', end_time: '20:00' });
  const away = api.createStudent({ name: '결석이', class_id: cls.class_id, enrollment_date: '2026-03-01' });
  const here = api.createStudent({ name: '출석이', class_id: cls.class_id, enrollment_date: '2026-03-01' });
  const items = api.saveSessionHomework({ lesson_date: GIVEN, class_id: cls.class_id, titles: ['p1', 'p2'] }).items;
  return { store, api, cls, away, here, items };
}

/** Save CHECKED from the lesson screen the way it sends it: every check at the default A. */
function saveDay(ctx, attendanceOfAway) {
  const { api, cls, away, here, items } = ctx;
  return api.saveTodaySession({
    lesson_date: CHECKED,
    class_id: cls.class_id,
    session: { progress: '진도' },
    prior: {
      assigned_date: GIVEN,
      checks: [away, here].flatMap((st) => items.map((it) => ({ item_id: it.item_id, student_id: st.student_id, status: 'A' })))
    },
    students: [
      { student_id: away.student_id, attendance: attendanceOfAway, concentration: attendanceOfAway === '결석' ? '' : 'A' },
      { student_id: here.student_id, attendance: '출석', concentration: 'A' }
    ]
  });
}

const checksOf = (ctx, student) => ctx.items.map((it) => {
  const row = ctx.store.readTable('HomeworkChecks').find((c) => c.item_id === it.item_id && c.student_id === student.student_id);
  return row ? row.status : '';
});
const lessonOf = (ctx, student) => ctx.api.getLessons(CHECKED, ctx.cls.class_id).find((l) => l.student_id === student.student_id);

describe('결석한 날의 숙제 기록', () => {
  it('stores the 결석 mark instead of the default A, on the checks and on the lesson', () => {
    const ctx = setup();
    saveDay(ctx, '결석');
    assert.deepEqual(checksOf(ctx, ctx.away), ['ABSENT', 'ABSENT']);
    assert.deepEqual(checksOf(ctx, ctx.here), ['A', 'A']);
    assert.equal(lessonOf(ctx, ctx.away).assignment_completion, 'ABSENT');
    assert.equal(lessonOf(ctx, ctx.here).assignment_completion, 'A');
  });

  it('leaves 결석 cells out of every rate, average and A·B·C count, and shows them as 결석', () => {
    const ctx = setup();
    saveDay(ctx, '결석');
    const { api, cls, away } = ctx;
    const own = api.getStudentHomework(away.student_id, MONTH);
    assert.equal(own.rate, null);
    assert.equal(own.average, null);
    assert.deepEqual(own.missing, []);
    assert.deepEqual(own.rows[0].items.map((i) => i.status), ['결석', '결석']);
    const row = api.getClassHomeworkLog(cls.class_id, MONTH).rows.find((r) => r.date === GIVEN);
    assert.equal(row.rate, 100);
    assert.equal(row.cells[away.student_id].absent, 2);
    assert.equal(row.cells[away.student_id].checked, 0);
    assert.deepEqual(row.cells[away.student_id].grades.map((g) => g.grade), ['결석', '결석']);
    const stats = api.getMonthlyStats(away.student_id, 2026, 9);
    assert.deepEqual([stats.assignment_A, stats.assignment_B, stats.assignment_C, stats.absent_count], [0, 0, 0, 1]);
  });

  it('says so in the daily and monthly reports', () => {
    const ctx = setup();
    saveDay(ctx, '결석');
    const daily = ctx.api.generateDailyReport(lessonOf(ctx, ctx.away).lesson_id).text;
    assert.match(daily, /오늘 수업에 결석했습니다\./);
    assert.match(daily, /1\. 테스트: 결석/);
    assert.match(daily, /2\. 과제 이행률: 결석/);
    assert.doesNotMatch(daily, /- p1:/);
    const present = ctx.api.generateDailyReport(lessonOf(ctx, ctx.here).lesson_id).text;
    assert.doesNotMatch(present, /결석/);
    assert.match(present, /- p1: A/);
    const monthly = LMS.buildMonthlyReport(ctx.api.getMonthlyStats(ctx.away.student_id, 2026, 9), ctx.away, {});
    assert.match(monthly, /과제 이행률은 A 0회, B 0회, C 0회 \(결석 1회 제외\)였습니다\./);
    const full = LMS.buildMonthlyReport(ctx.api.getMonthlyStats(ctx.here.student_id, 2026, 9), ctx.here, {});
    assert.match(full, /과제 이행률은 A 1회, B 0회, C 0회였습니다\./);
  });

  it('turns saved grades into the mark when a lesson becomes 결석, and gives them back on 출석', () => {
    const ctx = setup();
    saveDay(ctx, '출석');
    assert.deepEqual(checksOf(ctx, ctx.away), ['A', 'A']);
    const id = lessonOf(ctx, ctx.away).lesson_id;
    ctx.api.updateLessonAttendance({ lesson_id: id, attendance: '결석' });
    assert.deepEqual(checksOf(ctx, ctx.away), ['ABSENT', 'ABSENT']);
    assert.equal(lessonOf(ctx, ctx.away).assignment_completion, 'ABSENT');
    ctx.api.updateLessonAttendance({ lesson_id: id, attendance: '출석' });
    assert.deepEqual(checksOf(ctx, ctx.away), ['A', 'A']);
    assert.equal(lessonOf(ctx, ctx.away).assignment_completion, 'A');
  });

  it('goes back to ungraded on 출석 when nothing was graded before', () => {
    const ctx = setup();
    saveDay(ctx, '결석');
    ctx.api.updateLessonAttendance({ lesson_id: lessonOf(ctx, ctx.away).lesson_id, attendance: '출석' });
    assert.deepEqual(checksOf(ctx, ctx.away), ['', '']);
    assert.equal(lessonOf(ctx, ctx.away).assignment_completion, '');
  });

  it('keeps a grade entered later for a 결석 day, and the day itself stays 결석', () => {
    const ctx = setup();
    saveDay(ctx, '결석');
    ctx.api.saveHomeworkChecks({
      lesson_date: GIVEN, class_id: ctx.cls.class_id,
      checks: [{ student_id: ctx.away.student_id, item_id: ctx.items[0].item_id, status: 'B' }]
    });
    assert.deepEqual(checksOf(ctx, ctx.away), ['B', 'ABSENT']);
    assert.equal(lessonOf(ctx, ctx.away).assignment_completion, 'ABSENT');
    saveDay(ctx, '결석');
    assert.deepEqual(checksOf(ctx, ctx.away), ['B', 'ABSENT']);
    assert.equal(ctx.api.getStudentHomework(ctx.away.student_id, MONTH).rate, 0);
  });

  it('takes the grade of what was graded meanwhile when the day turns 출석 again', () => {
    const ctx = setup();
    saveDay(ctx, '결석');
    ctx.api.saveHomeworkChecks({
      lesson_date: GIVEN, class_id: ctx.cls.class_id,
      checks: [{ student_id: ctx.away.student_id, item_id: ctx.items[0].item_id, status: 'B' }]
    });
    ctx.api.updateLessonAttendance({ lesson_id: lessonOf(ctx, ctx.away).lesson_id, attendance: '출석' });
    assert.deepEqual(checksOf(ctx, ctx.away), ['B', '']);
    assert.equal(lessonOf(ctx, ctx.away).assignment_completion, 'B');
  });

  it('marks homework items added afterwards for a student who was 결석 when they were checked', () => {
    const ctx = setup();
    saveDay(ctx, '결석');
    const items = ctx.api.saveSessionHomework({
      lesson_date: GIVEN, class_id: ctx.cls.class_id,
      items: ctx.items.map((it) => ({ item_id: it.item_id, title: it.title })).concat([{ title: 'p3' }])
    }).items;
    assert.equal(items.length, 3);
    const statusOf = (student) => ctx.store.readTable('HomeworkChecks')
      .filter((c) => c.item_id === items[2].item_id && c.student_id === student.student_id).map((c) => c.status);
    assert.deepEqual(statusOf(ctx.away), ['ABSENT']);
    assert.deepEqual(statusOf(ctx.here), []);
    assert.deepEqual(checksOf(ctx, ctx.here), ['A', 'A']);
  });

  it('refuses the mark as a hand-entered grade', () => {
    const ctx = setup();
    assert.throws(() => ctx.api.saveHomeworkChecks({
      lesson_date: GIVEN, class_id: ctx.cls.class_id,
      checks: [{ student_id: ctx.here.student_id, item_id: ctx.items[0].item_id, status: 'ABSENT' }]
    }), /A, B, C/);
  });

  it('tells the lesson screen who was 결석 the day the homework was given', () => {
    const ctx = setup();
    ctx.api.saveLesson({ lesson_date: GIVEN, class_id: ctx.cls.class_id, student_id: ctx.away.student_id, attendance: '결석' });
    ctx.api.saveLesson({ lesson_date: GIVEN, class_id: ctx.cls.class_id, student_id: ctx.here.student_id, attendance: '출석' });
    const day = ctx.api.getTodayClassSession(CHECKED, ctx.cls.class_id);
    assert.deepEqual(day.prior_homework.absent_on_assigned, { [ctx.away.student_id]: true });
  });

  it('v11 marks the 결석 days already stored and keeps what they had', () => {
    const ctx = setup();
    saveDay(ctx, '출석');
    // Put the data back the way the old code stored a 결석 day: default A everywhere.
    ctx.store.writeTable('Lessons', ctx.store.readTable('Lessons').map((l) => (
      l.student_id === ctx.away.student_id ? { ...l, attendance: '결석', concentration: 'ABSENT' } : l)));
    ctx.store.writeTable('_Meta', ctx.store.readTable('_Meta').map((m) => (m.prefix === 'SCHEMA' ? { ...m, next_seq: 10 } : m)));
    const api = LMS.createService(ctx.store);
    assert.equal(api.ensureSchema(), true);
    assert.deepEqual(checksOf(ctx, ctx.away), ['ABSENT', 'ABSENT']);
    assert.deepEqual(checksOf(ctx, ctx.here), ['A', 'A']);
    const lesson = lessonOf({ ...ctx, api }, ctx.away);
    assert.equal(lesson.assignment_completion, 'ABSENT');
    assert.equal(lesson.assignment_before_absent, 'A');
    const kept = ctx.store.readTable('HomeworkChecks').filter((c) => c.student_id === ctx.away.student_id).map((c) => c.status_before_absent);
    assert.deepEqual(kept, ['A', 'A']);
    assert.equal(api.ensureSchema(), false);
  });
});
