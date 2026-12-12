'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const LMS = require('../src/01_Service.js');
const { createMemoryStore } = require('./memory-store.js');

const MON = [{ day: '월', start: '18:00', end: '20:00' }];
const TUE = [{ day: '화', start: '18:00', end: '20:00' }];

/** The exam period module over plain tables, with the assignment module wired as in the service. */
function moduleOver(tables, today = '2026-11-05') {
  let seq = 0;
  const base = {
    table: (name) => tables[name] || (tables[name] = []),
    saveTable: (name, rows) => { tables[name] = rows; },
    today: () => today,
    now: () => today + 'T09:00:00',
    nextIds: (prefix, n) => Array.from({ length: n || 1 }, () => prefix + '_' + (++seq))
  };
  const placementResume = { recompute: null, notify: (id) => { if (placementResume.recompute) placementResume.recompute(id); } };
  const asg = LMS.createAssignments({ ...base, onPlacementChanged: (id) => placementResume.notify(id) });
  const periods = LMS.createExamPeriods({
    ...base,
    assignments: asg,
    requireStudent: (id) => {
      const row = LMS.findById(tables.Students || [], 'student_id', id);
      if (!row) throw new Error('학생 정보를 찾을 수 없습니다.');
      return row;
    }
  });
  placementResume.recompute = (id) => periods.recomputeResume(id);
  return { periods, asg, tables };
}

/** Period P (11-02 ~ 11-30) suspends A (Mon); B (Tue) is not suspended. X is P's exam class, Y another period's. */
function fixture() {
  return moduleOver({
    Classes: [
      { class_id: 'A', class_name: 'A반', class_type: '정규', status: '운영', schedule: MON },
      { class_id: 'B', class_name: 'B반', class_type: '정규', status: '운영', schedule: TUE },
      { class_id: 'X', class_name: '대비반', class_type: '시험대비', status: '운영', exam_period_id: 'P', schedule: MON },
      { class_id: 'Y', class_name: '다른 대비반', class_type: '시험대비', status: '운영', exam_period_id: 'Q', schedule: MON },
      { class_id: 'Z', class_name: '정규인데 기간 값', class_type: '정규', status: '운영', exam_period_id: 'P', schedule: MON }
    ],
    Students: [
      { student_id: 's1', name: '가', status: '재원', school: '한빛중학교', grade: '중2' },
      { student_id: 's2', name: '나', status: '재원', school: '한빛중학교', grade: '중2' },
      { student_id: 's3', name: '다', status: '재원', school: '한빛중학교', grade: '중2' }
    ],
    ExamPeriods: [
      { exam_period_id: 'P', title: '기말', start_date: '2026-11-02', end_date: '2026-11-30', status: '진행', suspended_class_ids: ['A'], class_resume_dates: {} },
      { exam_period_id: 'Q', title: '다음', start_date: '2026-12-07', end_date: '2026-12-20', status: '준비', suspended_class_ids: ['B'], class_resume_dates: {} }
    ],
    StudentClasses: [
      { id: 'r1', student_id: 's1', class_id: 'A', start_date: '2026-09-01', end_date: '', status: '현재' },
      { id: 'r2', student_id: 's2', class_id: 'A', start_date: '2026-09-01', end_date: '', status: '현재' },
      { id: 'r3', student_id: 's3', class_id: 'B', start_date: '2026-09-01', end_date: '', status: '현재' },
      { id: 't1', student_id: 's1', class_id: 'X', start_date: '2026-11-02', end_date: '2026-11-12', status: '임시', source_class_id: 'A' },
      { id: 't2', student_id: 's2', class_id: 'X', start_date: '2026-11-02', end_date: '2026-11-18', status: '임시', source_class_id: 'A' },
      { id: 't3', student_id: 's3', class_id: 'X', start_date: '2026-11-02', end_date: '2026-11-10', status: '임시', source_class_id: 'B' }
    ],
    Lessons: [],
    SchoolExams: []
  });
}

const periodRow = (tables, id = 'P') => tables.ExamPeriods.find((p) => p.exam_period_id === id);

describe('exam period module: 시험대비 반 and state', () => {
  it('answers which classes are the period\'s exam-prep classes', () => {
    const { periods } = fixture();
    assert.deepEqual(periods.classIds('P'), ['X'], 'not another period\'s, not a regular class with a stray period id');
    assert.deepEqual(periods.classes('Q').map((c) => c.class_id), ['Y']);
    assert.deepEqual(periods.classIds('none'), []);
  });

  it('labels the period by its status and dates', () => {
    const { periods } = fixture();
    const p = { start_date: '2026-11-02', end_date: '2026-11-30', status: '진행' };
    assert.equal(periods.state(p, '2026-11-01'), '예정');
    assert.equal(periods.state(p, '2026-11-02'), '진행 중');
    assert.equal(periods.state(p, '2026-12-01'), '끝남');
    assert.equal(periods.state({ ...p, status: '종료' }, '2026-11-10'), '마감');
    assert.equal(periods.state({ ...p, status: '취소' }, '2026-11-10'), '취소');
  });

  it('requirePeriod throws the one Korean message', () => {
    const { periods } = fixture();
    assert.equal(periods.requirePeriod('P').title, '기말');
    assert.throws(() => periods.requirePeriod('nope'), /시험대비 기간을 찾을 수 없습니다/);
  });
});

describe('exam period module: 휴강 반 and 복귀일', () => {
  it('a suspended class resumes the day after its first moved student is back', () => {
    const { periods, tables } = fixture();
    periods.recomputeResume('P');
    // s3 is away from B, which is not suspended, so only s1 and s2 count for A.
    assert.deepEqual(periodRow(tables).class_resume_dates, { A: '2026-11-12' });
    const p = periodRow(tables);
    assert.equal(periods.lastSuspendedDay(p, 'A'), '2026-11-12');
    assert.equal(periods.resumeDate(p, 'A'), '2026-11-13');
    assert.deepEqual(periods.returns(p, 'A'), [
      { date: '2026-11-13', student_ids: ['s1'] },
      { date: '2026-11-19', student_ids: ['s2'] }
    ]);
  });

  it('without moved students the class stays off for the whole period', () => {
    const { periods, tables } = fixture();
    tables.StudentClasses = tables.StudentClasses.filter((r) => r.status !== '임시');
    periods.setSuspended('P', ['A', 'B']);
    assert.deepEqual(periodRow(tables).class_resume_dates, { A: '2026-11-30', B: '2026-11-30' });
    assert.equal(periods.resumeDate(periodRow(tables), 'A'), '2026-12-01');
    assert.deepEqual(periods.returns(periodRow(tables), 'A'), []);
  });

  it('counts a student attending the suspended class even when placed from another class', () => {
    const { periods, tables } = fixture();
    tables.StudentClasses.push({ id: 'r4', student_id: 's3', class_id: 'A', start_date: '2026-09-01', end_date: '', status: '현재' });
    periods.recomputeResume('P');
    assert.equal(periodRow(tables).class_resume_dates.A, '2026-11-10');
  });

  it('placement changes through the assignment module keep resume dates current', () => {
    const { periods, asg, tables } = fixture();
    periods.recomputeResume('P');
    asg.endTemp('t2', '2026-11-05');
    assert.equal(periodRow(tables).class_resume_dates.A, '2026-11-05');
    asg.removeTemp('t2');
    assert.equal(periodRow(tables).class_resume_dates.A, '2026-11-12');
  });

  it('places a class against periods on a date: exam class, suspended, upcoming or none', () => {
    const { periods, tables } = fixture();
    periods.recomputeResume('P');
    const cls = (id) => tables.Classes.find((c) => c.class_id === id);
    assert.deepEqual(periods.classContext(cls('X'), '2026-11-05'), { kind: 'exam_class', period: periodRow(tables) });
    const a = periods.classContext(cls('A'), '2026-11-09');
    assert.equal(a.kind, 'suspended');
    assert.equal(a.resume_date, '2026-11-13');
    assert.equal(periods.classContext(cls('A'), '2026-11-16'), null, 'resumed');
    const b = periods.classContext(cls('B'), '2026-11-05');
    assert.equal(b.kind, 'upcoming');
    assert.equal(b.period.exam_period_id, 'Q');
    assert.equal(b.resume_date, '2026-12-21');
    periodRow(tables, 'Q').status = '취소';
    assert.equal(periods.classContext(cls('B'), '2026-11-05'), null, 'a cancelled period suspends nothing');
  });

  it('never treats 특강 as exam-suspended, even if listed in suspended_class_ids', () => {
    const { periods, tables } = fixture();
    tables.Classes.push({
      class_id: 'S', class_name: '단기특강', class_type: '특강', status: '운영',
      start_date: '2026-11-01', end_date: '2026-11-30', schedule: MON
    });
    periodRow(tables).suspended_class_ids = ['A', 'S'];
    periods.recomputeResume('P');
    assert.equal(periods.classContext(tables.Classes.find((c) => c.class_id === 'S'), '2026-11-09'), null);
    assert.deepEqual(periods.suspendedOn('2026-11-09').map((c) => c.class_id), ['A']);
  });

  it('lists the regular classes that would meet on a date but are suspended', () => {
    const { periods, tables } = fixture();
    periods.recomputeResume('P');
    assert.deepEqual(periods.suspendedOn('2026-11-09'), [
      { class_id: 'A', class_name: 'A반', period_title: '기말', resume_date: '2026-11-13' }
    ]);
    assert.deepEqual(periods.suspendedOn('2026-11-10'), [], 'A does not meet on Tuesday');
    assert.deepEqual(periods.suspendedOn('2026-11-16'), [], 'A is back');
    tables.Classes.find((c) => c.class_id === 'A').status = '종료';
    assert.deepEqual(periods.suspendedOn('2026-11-09'), []);
  });

  it('suggests the return day from the last day of the matching school exam', () => {
    const { periods, tables } = fixture();
    const key = LMS.schoolGroupKey('한빛중학교', '중2');
    tables.SchoolExams.push(
      { school_exam_id: 'S1', school_key: key, school_year: '2026', semester: '2', exam_type: '기말', exam_date: '2026-11-16', exam_end_date: '2026-11-18', math_exam_date: '2026-11-17' },
      { school_exam_id: 'S2', school_key: key, school_year: '2026', semester: '1', exam_type: '기말', exam_date: '2026-11-05', exam_end_date: '2026-11-05' }
    );
    const p = { ...periodRow(tables), exam_year: '2026', exam_semester: '2', exam_type: '기말' };
    assert.equal(periods.schoolExamLastDay(p, key), '2026-11-18', 'last exam day, not the math day');
    assert.equal(periods.schoolExamLastDay({ ...p, exam_semester: '' }, key), '2026-11-05', 'earliest match without a semester');
    assert.equal(periods.schoolExamLastDay(p, 'other'), '');
  });
});

describe('exam period module: commands', () => {
  it('forgetting a deleted regular class lifts it from suspension lists and resume dates', () => {
    const { periods, tables } = fixture();
    periods.recomputeResume('P');
    periods.forgetClass(tables.Classes.find((c) => c.class_id === 'A'));
    assert.deepEqual(periodRow(tables).suspended_class_ids, []);
    assert.deepEqual(periodRow(tables).class_resume_dates, {});
    assert.deepEqual(periodRow(tables, 'Q').suspended_class_ids, ['B'], 'other periods untouched');
  });

  it('check.remove answers with the message remove throws', () => {
    const { periods, tables } = fixture();
    assert.equal(periods.check.remove('P'), '');
    assert.match(periods.check.remove('nope'), /시험대비 기간을 찾을 수 없습니다/);
    tables.Lessons.push({ lesson_id: 'L1', student_id: 's1', class_id: 'X', lesson_date: '2026-11-02' });
    const problem = periods.check.remove('P');
    assert.match(problem, /수업 기록이 있는 시험대비 기간/);
    assert.throws(() => periods.remove('P'), { message: problem });
    tables.Lessons = [];
    assert.equal(periods.remove('P'), true);
    assert.equal(periods.find('P'), null);
    assert.deepEqual(tables.Classes.map((c) => c.class_id), ['A', 'B', 'Y', 'Z']);
    assert.ok(!tables.StudentClasses.some((r) => r.class_id === 'X'));
  });

  it('shrinking the dates clamps placements and recomputes resume dates', () => {
    const { periods, tables } = fixture();
    periods.save({ exam_period_id: 'P', title: '기말', start_date: '2026-11-02', end_date: '2026-11-11' });
    const t2 = tables.StudentClasses.find((r) => r.id === 't2');
    assert.equal(t2.end_date, '2026-11-11');
    assert.equal(periodRow(tables).class_resume_dates.A, '2026-11-11');
  });

  it('closing closes the period and its exam-prep classes only', () => {
    const { periods, tables } = fixture();
    periods.close('P');
    assert.equal(periodRow(tables).status, '종료');
    const status = (id) => tables.Classes.find((c) => c.class_id === id).status;
    assert.equal(status('X'), '종료');
    assert.equal(status('Y'), '운영');
    assert.equal(status('Z'), '운영');
  });
});

describe('teacher control over 휴강 and 복귀', () => {
  const meets = (tables, id, date) => LMS.classMeetsOnDate(tables.Classes.find((c) => c.class_id === id), date, tables.ExamPeriods);
  const rel = (tables, id) => tables.StudentClasses.find((r) => r.id === id);

  it('hand-set windows win over return dates and survive placement changes', () => {
    const { periods, asg, tables } = fixture();
    periods.setClassWindows('P', 'A', [{ from: '2026-11-23', to: '2026-11-30' }, { from: '2026-11-02', to: '2026-11-09' }]);
    const off = () => ['2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23'].filter((d) => !meets(tables, 'A', d));
    assert.deepEqual(off(), ['2026-11-02', '2026-11-09', '2026-11-23'], 'meets between the windows');
    asg.endTemp('t2', '2026-11-05');
    assert.deepEqual(off(), ['2026-11-02', '2026-11-09', '2026-11-23']);
    const a = tables.Classes[0];
    assert.equal(periods.classContext(a, '2026-11-09').resume_date, '2026-11-10');
    assert.deepEqual(
      (({ kind, from }) => ({ kind, from }))(periods.classContext(a, '2026-11-16')), { kind: 'upcoming', from: '2026-11-23' });
    periods.setClassWindows('P', 'A', null);
    assert.equal(meets(tables, 'A', '2026-11-09'), true, 'back to following t2, who returned on 11-06');
  });

  it('refuses windows that are reversed, overlapping, outside the period or on an exam class', () => {
    const { periods } = fixture();
    const set = (...w) => () => periods.setClassWindows('P', 'A', w.map(([from, to]) => ({ from, to })));
    assert.throws(set(['2026-11-10', '2026-11-05']), /빠릅니다/);
    assert.throws(set(['2026-11-02', '2026-11-10'], ['2026-11-10', '2026-11-12']), /겹칩니다/);
    assert.throws(set(['2026-11-02', '2026-12-01']), /안이어야/);
    assert.throws(set(), /한 개 이상/);
    assert.throws(() => periods.setClassWindows('P', 'X', [{ from: '2026-11-02', to: '2026-11-03' }]), /정규 반만/);
  });

  it('unticking a class drops its windows', () => {
    const { periods, tables } = fixture();
    periods.setClassWindows('P', 'A', [{ from: '2026-11-02', to: '2026-11-09' }]);
    periods.setSuspended('P', []);
    assert.deepEqual(periodRow(tables).class_windows, {});
    assert.equal(meets(tables, 'A', '2026-11-02'), true);
  });

  it('closing brings the class and its students back at once, and keeps past days off', () => {
    const { periods, asg, tables } = fixture();
    tables.StudentClasses.push({ id: 't4', student_id: 's3', class_id: 'X', start_date: '2026-11-20', end_date: '2026-11-25', status: '임시', source_class_id: 'B' });
    periods.recomputeResume('P');
    assert.equal(meets(tables, 'A', '2026-11-09'), false);
    periods.close('P'); // today is 11-05
    assert.equal(periodRow(tables).closed_on, '2026-11-05');
    assert.equal(meets(tables, 'A', '2026-11-02'), false);
    assert.equal(meets(tables, 'A', '2026-11-09'), true);
    assert.deepEqual(asg.members('A', '2026-11-09').map((s) => s.student_id), ['s1', 's2']);
    assert.deepEqual(asg.members('B', '2026-11-24').map((s) => s.student_id), ['s3'], 'a placement that had not started never happens');

    const { skipped } = periods.reopen('P');
    assert.deepEqual(skipped, []);
    assert.equal(tables.Classes.find((c) => c.class_id === 'X').status, '운영');
    assert.equal(meets(tables, 'A', '2026-11-09'), false);
    assert.deepEqual([rel(tables, 't1').end_date, rel(tables, 't4').status, rel(tables, 't4').end_date], ['2026-11-12', '임시', '2026-11-25']);
  });

  it('closing keeps a lesson already recorded today in the exam class', () => {
    const { periods, tables } = fixture();
    tables.Lessons.push({ lesson_id: 'L1', class_id: 'X', student_id: 's1', lesson_date: '2026-11-05' });
    periods.close('P');
    assert.equal(periodRow(tables).closed_on, '2026-11-06');
    assert.equal(rel(tables, 't1').end_date, '2026-11-05');
  });

  it('reopening restores only the classes closing ended, and names students it could not put back', () => {
    const { periods, tables } = fixture();
    tables.Classes.push({ class_id: 'X2', class_name: '먼저 끝난 반', class_type: '시험대비', status: '종료', exam_period_id: 'P', schedule: MON });
    periods.close('P');
    const plannedEnd = rel(tables, 't2').reopen_end_date;
    assert.equal(plannedEnd, '2026-11-18');
    tables.Students.find((s) => s.student_id === 's2').status = '퇴원';
    assert.deepEqual(periods.reopen('P').skipped, ['나']);
    assert.equal(rel(tables, 't2').reopen_end_date, plannedEnd, 'keep the plan so a later reopen can restore');
    assert.equal(tables.Classes.find((c) => c.class_id === 'X2').status, '종료');
    assert.throws(() => periods.reopen('P'), /마감한 시험대비 기간이 아닙니다/);
    tables.Students.find((s) => s.student_id === 's2').status = '재원';
    periods.close('P');
    assert.deepEqual(periods.reopen('P').skipped, []);
    assert.deepEqual([rel(tables, 't2').end_date, rel(tables, 't2').reopen_end_date], [plannedEnd, '']);
  });

  it('a period closed before closed_on existed keeps suspending until reopened and closed again', () => {
    const { periods, tables } = fixture();
    Object.assign(periodRow(tables), { status: '종료' });
    tables.Classes.find((c) => c.class_id === 'X').status = '종료';
    assert.equal(meets(tables, 'A', '2026-11-09'), false);
    periods.reopen('P');
    periods.close('P');
    assert.equal(meets(tables, 'A', '2026-11-09'), true);
  });

  it('changing the dates moves exam classes and the placements on the old last day', () => {
    const { periods, tables } = fixture();
    Object.assign(tables.Classes.find((c) => c.class_id === 'X'), { start_date: '2026-11-02', end_date: '2026-11-30' });
    rel(tables, 't2').end_date = '2026-11-30';
    periods.updateDates('P', { start_date: '2026-11-02', end_date: '2026-12-04' });
    assert.equal(tables.Classes.find((c) => c.class_id === 'X').end_date, '2026-12-04');
    assert.deepEqual([rel(tables, 't1').end_date, rel(tables, 't2').end_date], ['2026-11-12', '2026-12-04']);
    periods.updateDates('P', { start_date: '2026-11-02', end_date: '2026-11-11' });
    assert.deepEqual([rel(tables, 't1').end_date, rel(tables, 't2').end_date], ['2026-11-11', '2026-11-11']);
    assert.equal(periodRow(tables).title, '기말');
    tables.Lessons.push({ lesson_id: 'L1', class_id: 'X', student_id: 's1', lesson_date: '2026-11-09' });
    assert.throws(() => periods.updateDates('P', { start_date: '2026-11-02', end_date: '2026-11-08' }), /2026-11-09/);
  });

  it('shrinking the dates clamps hand-set windows and drops ones left outside', () => {
    const { periods, tables } = fixture();
    periods.setClassWindows('P', 'A', [
      { from: '2026-11-02', to: '2026-11-09' },
      { from: '2026-11-23', to: '2026-11-30' }
    ]);
    periods.updateDates('P', { start_date: '2026-11-02', end_date: '2026-11-11' });
    assert.deepEqual(periodRow(tables).class_windows, { A: [{ from: '2026-11-02', to: '2026-11-09' }] });
    assert.equal(meets(tables, 'A', '2026-11-09'), false);
    periods.updateDates('P', { start_date: '2026-11-10', end_date: '2026-11-11' });
    assert.deepEqual(periodRow(tables).class_windows, {}, 'all windows outside → follow return dates again');
  });

  it('previews a change without saving it', () => {
    const { tables } = fixture();
    const preview = LMS.createPeriodPreview({ table: (n) => tables[n] || [], today: () => '2026-11-05', now: () => 'now' });
    const before = JSON.stringify(tables);
    const closing = preview.previewPeriodChange('P', { kind: 'close' });
    const a = closing.classes.find((c) => c.class_id === 'A');
    assert.deepEqual(a.added, ['2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30']);
    assert.deepEqual(closing.classes.find((c) => c.class_id === 'X').removed.slice(0, 1), ['2026-11-09'], 'past days are not reported');
    assert.deepEqual(closing.students, ['가', '나', '다']);
    const lifted = preview.previewPeriodChange('P', { kind: 'suspended', class_ids: [] });
    assert.deepEqual(lifted.classes[0].added_past, ['2026-11-02']);
    assert.ok(!lifted.classes[0].added.includes('2026-11-02'), 'past days are only in added_past');
    assert.throws(() => preview.previewPeriodChange('P', { kind: 'nope' }), /확인할 수 없습니다/);
    assert.equal(JSON.stringify(tables), before);
  });
});

describe('findOrCreateForDates and createClass auto-link', () => {
  it('creates an open period, reuses overlap, and expands when the new range sticks out', () => {
    const { periods, tables } = moduleOver({});
    const a = periods.findOrCreateForDates('2026-11-02', '2026-11-20');
    assert.equal(a.title, '11월 시험대비');
    assert.equal(a.status, '진행');
    assert.equal(tables.ExamPeriods.length, 1);
    const b = periods.findOrCreateForDates('2026-11-10', '2026-11-15');
    assert.equal(b.exam_period_id, a.exam_period_id);
    assert.equal(tables.ExamPeriods.length, 1);
    const c = periods.findOrCreateForDates('2026-11-01', '2026-11-25');
    assert.equal(c.exam_period_id, a.exam_period_id);
    assert.equal(c.start_date, '2026-11-01');
    assert.equal(c.end_date, '2026-11-25');
    assert.equal(c.status, '진행');
  });

  it('marks 준비 → 진행 when expanding an overlapping period', () => {
    const { periods } = moduleOver({
      ExamPeriods: [{
        exam_period_id: 'P0', title: '대기', start_date: '2026-11-10', end_date: '2026-11-15',
        status: '준비', suspended_class_ids: [], class_resume_dates: {}, created_at: '', updated_at: ''
      }]
    });
    const expanded = periods.findOrCreateForDates('2026-11-01', '2026-11-25');
    assert.equal(expanded.exam_period_id, 'P0');
    assert.equal(expanded.start_date, '2026-11-01');
    assert.equal(expanded.end_date, '2026-11-25');
    assert.equal(expanded.status, '진행');
  });

  it('sets exam meta so midterm vs final pick the right schoolExamLastDay when both overlap', () => {
    const api = LMS.createService(createMemoryStore({ today: '2026-10-20', now: '2026-10-20T09:00:00' }));
    api.saveSchoolExam({
      school_year: '2026', semester: '2', exam_type: '중간', school: '한빛중', grade: '중2',
      exam_date: '2026-10-20', exam_end_date: '2026-10-22'
    });
    api.saveSchoolExam({
      school_year: '2026', semester: '2', exam_type: '기말', school: '한빛중', grade: '중2',
      exam_date: '2026-11-16', exam_end_date: '2026-11-18'
    });
    const finalCls = api.createClass({
      class_name: '기말대비', class_type: '시험대비', school_year: '2026', semester: '2',
      start_date: '2026-10-15', end_date: '2026-11-25', schedule: MON
    });
    const finalPeriod = api.getExamPeriods().find((p) => p.exam_period_id === finalCls.exam_period_id);
    assert.equal(finalPeriod.exam_type, '기말');
    assert.equal(finalPeriod.exam_year, '2026');
    assert.equal(finalPeriod.exam_semester, '2');
    const regular = api.createClass({ class_name: 'A반', grade: '중2', schedule: MON });
    const stu = api.createStudent({
      name: '가', grade: '중2', school: '한빛중', class_id: regular.class_id, enrollment_date: '2026-09-01'
    });
    const placed = api.addTempAssignment({ class_id: finalCls.class_id, student_id: stu.student_id });
    assert.equal(placed.end_date, '2026-11-18', '기말 filter beats earlier overlapping 중간');

    const midCls = api.createClass({
      class_name: '중간대비', class_type: '시험대비', school_year: '2026', semester: '2',
      start_date: '2026-10-01', end_date: '2026-10-25', schedule: TUE
    });
    const midPeriod = api.getExamPeriods().find((p) => p.exam_period_id === midCls.exam_period_id);
    assert.equal(midPeriod.exam_type, '중간');
    assert.notEqual(midCls.exam_period_id, finalCls.exam_period_id, 'incompatible exam_type → separate period');
    const midStu = api.createStudent({
      name: '나', grade: '중2', school: '한빛중', class_id: regular.class_id, enrollment_date: '2026-09-01'
    });
    const midPlaced = api.addTempAssignment({ class_id: midCls.class_id, student_id: midStu.student_id });
    assert.equal(midPlaced.end_date, '2026-10-22');
  });

  it('shortening 시험대비 end_date clamps existing temp placements', () => {
    const api = LMS.createService(createMemoryStore({ today: '2026-11-05', now: '2026-11-05T09:00:00' }));
    const regular = api.createClass({ class_name: 'A반', grade: '중2', schedule: MON });
    const stu = api.createStudent({
      name: '가', grade: '중2', school: '한빛중', class_id: regular.class_id, enrollment_date: '2026-09-01'
    });
    const exam = api.createClass({
      class_name: '대비반', class_type: '시험대비',
      start_date: '2026-11-02', end_date: '2026-11-30', schedule: MON
    });
    const placed = api.addTempAssignment({
      class_id: exam.class_id, student_id: stu.student_id, start_date: '2026-11-02', end_date: '2026-11-28'
    });
    assert.equal(placed.end_date, '2026-11-28');
    api.updateClass({
      class_id: exam.class_id, class_name: exam.class_name, class_type: '시험대비',
      start_date: '2026-11-02', end_date: '2026-11-15', schedule: MON
    });
    const after = api.getClassMembers(exam.class_id).current[0];
    assert.equal(after.end_date, '2026-11-15');
  });

  it('createClass for 시험대비 links exam_period_id and stores dates', () => {
    const api = LMS.createService(createMemoryStore({ today: '2026-11-05', now: '2026-11-05T09:00:00' }));
    const cls = api.createClass({
      class_name: '중2 대비',
      class_type: '시험대비',
      start_date: '2026-11-02',
      end_date: '2026-11-20',
      schedule: MON
    });
    assert.equal(cls.class_type, '시험대비');
    assert.equal(cls.start_date, '2026-11-02');
    assert.equal(cls.end_date, '2026-11-20');
    assert.ok(cls.exam_period_id);
    const period = api.getExamPeriods().find((p) => p.exam_period_id === cls.exam_period_id);
    assert.equal(period.start_date, '2026-11-02');
    assert.equal(period.end_date, '2026-11-20');
    const again = api.createClass({
      class_name: '중3 대비',
      class_type: '시험대비',
      start_date: '2026-11-05',
      end_date: '2026-11-18',
      schedule: TUE
    });
    assert.equal(again.exam_period_id, cls.exam_period_id);
  });

  it('updateClass keeps/links exam_period_id for 시험대비 and refuses type switch away', () => {
    const api = LMS.createService(createMemoryStore({ today: '2026-11-05', now: '2026-11-05T09:00:00' }));
    const regular = api.createClass({ class_name: '정규', grade: '중2', schedule: MON });
    const into = api.updateClass({
      class_id: regular.class_id,
      class_name: '정규→대비',
      class_type: '시험대비',
      start_date: '2026-11-02',
      end_date: '2026-11-20',
      schedule: MON
    });
    assert.equal(into.class_type, '시험대비');
    assert.ok(into.exam_period_id);
    const widened = api.updateClass({
      class_id: into.class_id,
      class_name: into.class_name,
      class_type: '시험대비',
      start_date: '2026-11-01',
      end_date: '2026-11-25',
      schedule: MON
    });
    assert.equal(widened.exam_period_id, into.exam_period_id);
    const period = api.getExamPeriods().find((p) => p.exam_period_id === widened.exam_period_id);
    assert.equal(period.start_date, '2026-11-01');
    assert.equal(period.end_date, '2026-11-25');
    assert.throws(() => api.updateClass({
      class_id: into.class_id,
      class_name: into.class_name,
      class_type: '정규',
      schedule: MON
    }), /종류는 바꿀 수 없습니다/);
  });

  it('temp place + suspend from class APIs after auto-linked createClass', () => {
    const api = LMS.createService(createMemoryStore({ today: '2026-11-05', now: '2026-11-05T09:00:00' }));
    const regular = api.createClass({ class_name: 'A반', grade: '중2', weekday: '월', start_time: '18:00', end_time: '20:00' });
    const s = api.createStudent({ name: '가', grade: '중2', school: '한빛중', class_id: regular.class_id, enrollment_date: '2026-09-01' });
    const exam = api.createClass({
      class_name: '대비반',
      class_type: '시험대비',
      start_date: '2026-11-02',
      end_date: '2026-11-30',
      schedule: MON
    });
    const placed = api.addTempAssignments({
      class_id: exam.class_id,
      students: [{ student_id: s.student_id, start_date: '2026-11-02' }]
    });
    assert.equal(placed.count, 1);
    assert.equal(api.getClassMembers(exam.class_id).current[0].end_date, '2026-11-30', 'omitted end_date → class/period end');
    api.setPeriodSuspendedClasses(exam.exam_period_id, [regular.class_id]);
    const members = api.getClassMembers(exam.class_id);
    assert.equal(members.class_type, '시험대비');
    assert.equal(members.current.length, 1);
    assert.equal(members.current[0].source_class_id, regular.class_id);
    assert.deepEqual(members.suspended.map((c) => c.class_id), [regular.class_id]);
    const listed = api.getClassList({ class_type: '시험대비' });
    assert.ok(listed.some((c) => c.class_id === exam.class_id));
  });
});

describe('exam period screens agree on 복귀일', () => {
  it('class list, class overview, today board and period detail show the same resume date', () => {
    const TODAY = '2026-11-09';
    const api = LMS.createService(createMemoryStore({ today: TODAY, now: TODAY + 'T09:00:00' }));
    const a = api.createClass({ class_name: 'A반', grade: '중2', weekday: '월', start_time: '18:00', end_time: '20:00' }).class_id;
    const s1 = api.createStudent({ name: '가', grade: '중2', class_id: a, enrollment_date: '2026-09-01' }).student_id;
    const s2 = api.createStudent({ name: '나', grade: '중2', class_id: a, enrollment_date: '2026-09-01' }).student_id;
    const period = api.saveExamPeriod({ title: '기말', start_date: '2026-11-02', end_date: '2026-11-30' });
    api.applyExamGroups(period.exam_period_id, {
      groups: [{ class_name: '대비반', schedule: [{ day: '월', start: '18:00', end: '20:00' }],
        students: [{ student_id: s1, end_date: '2026-11-12' }, { student_id: s2, end_date: '2026-11-18' }] }],
      suspended_class_ids: [a]
    });
    const listed = api.getClassList().find((c) => c.class_id === a).exam;
    const overview = api.getClassOverview(a).exam;
    const board = api.getTodayBoard(TODAY).suspended.find((c) => c.class_id === a);
    const detail = api.getExamPeriodDetail(period.exam_period_id).suspended.find((c) => c.class_id === a);
    assert.equal(listed.kind, 'suspended');
    assert.deepEqual([listed.resume_date, overview.resume_date, board.resume_date, detail.resume_date], Array(4).fill('2026-11-13'));
    assert.equal(detail.last_suspended, '2026-11-12');
    assert.deepEqual(detail.returns, [{ date: '2026-11-13', names: ['가'] }, { date: '2026-11-19', names: ['나'] }]);
  });
});
