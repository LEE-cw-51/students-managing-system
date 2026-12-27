'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const LMS = require('../src/01_Service.js');
const { createMemoryStore } = require('./memory-store.js');
const { seedRich } = require('../scripts/dev-data.js');

const TODAY = '2026-10-26'; // Monday: 중2 A반 meets, previous lesson 10-21

function seeded() {
  const store = createMemoryStore({ today: TODAY, now: TODAY + 'T09:00:00' });
  const api = LMS.createService(store);
  api.ensureSchema();
  const demo = seedRich(api, TODAY);
  return { api, store, demo, classId: demo.classes[0].class_id };
}

function payload(s, overrides) {
  const ses = s.api.getTodayClassSession(TODAY, s.classId);
  const prior = ses.prior_homework;
  return Object.assign({
    lesson_date: TODAY,
    class_id: s.classId,
    session: { progress: '11. 피타고라스 정리', content: '증명', test_title: '확인 테스트', test_max_score: '10', test_difficulty: '중', class_notice: '' },
    prior: {
      assigned_date: prior.assigned_date,
      checks: ses.students.flatMap((st) => prior.items.map((it) => ({ item_id: it.item_id, student_id: st.student_id, status: 'A' })))
    },
    homework_items: [{ title: '교재 80~83쪽' }, { title: '오답 정리' }],
    students: ses.students.map((st, i) => ({
      student_id: st.student_id,
      attendance: i === 0 ? '결석' : '출석',
      test_status: '실시',
      test_score: 8,
      concentration: 'A',
      assignment_completion: i === 2 ? 'C' : '',
      special_note: i === 1 ? '질문 많음' : ''
    }))
  }, overrides || {});
}

describe('saveTodaySession', () => {
  it('saves checks, homework, session and students together', () => {
    const s = seeded();
    const p = payload(s);
    const res = s.api.saveTodaySession(p);
    assert.equal(res.saved_count, 4);
    const lessons = s.api.getLessons(TODAY, s.classId);
    const byId = Object.fromEntries(lessons.map((l) => [l.student_id, l]));
    const [absent, second, third, fourth] = p.students.map((x) => byId[x.student_id]);

    assert.equal(absent.attendance, '결석');
    assert.equal(absent.test_status, '미실시', 'absent → no test');
    assert.equal(absent.concentration, 'ABSENT');
    assert.equal(second.assignment_completion, 'A', 'grade from homework checks (T2)');
    assert.equal(third.assignment_completion, 'C', 'manual grade wins');
    assert.equal(fourth.test_max_score, 10);
    assert.equal(second.progress, '11. 피타고라스 정리', 'session progress copied (T4)');
    assert.equal(second.homework, '교재 80~83쪽\n오답 정리');

    const report = s.api.generateDailyReport(second.lesson_id).text;
    assert.match(report, /교재 80~83쪽/, 'homework reaches the daily report (T3)');
    assert.match(report, /질문 많음/);
    assert.equal(s.api.getClassSession(TODAY, s.classId).test_title, '확인 테스트');
  });

  it('one save applies prior checks with today class and personal homework titles', () => {
    const s = seeded();
    const ses = s.api.getTodayClassSession(TODAY, s.classId);
    const first = ses.students[0].student_id;
    const priorChecks = ses.students.flatMap((st) =>
      (ses.prior_homework.items || []).map((it) => ({
        item_id: it.item_id, student_id: st.student_id, status: 'A'
      }))
    );
    const res = s.api.saveTodaySession({
      lesson_date: TODAY,
      class_id: s.classId,
      session: { progress: '진도', test_max_score: '10', test_difficulty: '중' },
      prior: { assigned_date: ses.prior_homework.assigned_date, checks: priorChecks },
      homework_items: [{ title: '공통숙제' }],
      students: ses.students.map((st, i) => ({
        student_id: st.student_id,
        attendance: '출석',
        test_status: '미실시',
        personal_homework: i === 0 ? [{ title: '개인보충' }] : undefined
      }))
    });
    assert.equal(res.grades[first], 'A');
    const lesson = s.api.getLessons(TODAY, s.classId).find((l) => l.student_id === first);
    assert.equal(lesson.homework, '공통숙제\n개인보충');
    assert.equal(lesson.assignment_completion, 'A');
    const hw = s.api.getSessionHomework(TODAY, s.classId);
    assert.deepEqual(hw.class_items.map((it) => it.title), ['공통숙제']);
    assert.deepEqual(
      hw.items.filter((it) => it.student_id === first).map((it) => it.title),
      ['개인보충']
    );
  });

  it('students with their own progress get it in their daily report', () => {
    const s = seeded();
    const p = payload(s);
    p.students[1] = Object.assign({}, p.students[1], { progress_own: 'Y', progress: '10. 복습' });
    p.students[2] = Object.assign({}, p.students[2], { progress_own: 'Y', progress: '12. 선행' });
    s.api.saveTodaySession(p);
    const byId = Object.fromEntries(s.api.getLessons(TODAY, s.classId).map((l) => [l.student_id, l]));
    const progressLine = (i) => s.api.generateDailyReport(byId[p.students[i].student_id].lesson_id).text
      .split('\n').find((line) => line.includes('학습 진도'));
    assert.equal(progressLine(1), '3. 학습 진도: 10. 복습');
    assert.equal(progressLine(2), '3. 학습 진도: 12. 선행');
    assert.equal(progressLine(3), '3. 학습 진도: 11. 피타고라스 정리');
    assert.equal(s.api.getClassSession(TODAY, s.classId).progress, '11. 피타고라스 정리');

    const row = s.api.getClassProgressLog(s.classId, { start: TODAY, end: TODAY }).rows.find((r) => r.date === TODAY);
    assert.equal(row.progress, '11. 피타고라스 정리');
    assert.equal(row.own_progress_count, 2);
  });

  it('saves a student on another paper and keeps it through class test edits', () => {
    const s = seeded();
    const p = payload(s);
    p.students[2] = Object.assign({}, p.students[2], {
      test_own: 'Y', test_title: '심화 테스트', test_max_score: '20', test_difficulty: '상', test_score: 15
    });
    s.api.saveTodaySession(p);
    const lessonOf = (i) => s.api.getLessons(TODAY, s.classId).find((l) => l.student_id === p.students[i].student_id);
    const own = lessonOf(2);
    assert.equal(own.test_own, 'Y');
    assert.equal(own.test_title, '심화 테스트');
    assert.equal(own.test_max_score, 20);
    assert.equal(own.test_difficulty, '상');
    assert.equal(lessonOf(3).test_own, '');
    assert.equal(lessonOf(3).test_title, '');
    assert.equal(lessonOf(3).test_max_score, 10);
    assert.equal(s.api.getClassSession(TODAY, s.classId).test_max_score, 10, 'own max never becomes the class max');

    const reloaded = s.api.getTodayClassSession(TODAY, s.classId).students.find((st) => st.student_id === p.students[2].student_id).lesson;
    assert.deepEqual(
      [reloaded.test_own, reloaded.test_title, reloaded.test_max_score, reloaded.test_difficulty],
      ['Y', '심화 테스트', 20, '상']
    );
    const classRow = s.api.getTodayClassSession(TODAY, s.classId).students.find((st) => st.student_id === p.students[3].student_id).lesson;
    assert.equal(classRow.test_own, '');
    assert.equal(classRow.test_title, '');

    s.api.saveClassSession({ lesson_date: TODAY, class_id: s.classId, test_max_score: 12, test_difficulty: '하' });
    assert.equal(lessonOf(2).test_max_score, 20, 'class edit leaves the own paper');
    assert.equal(lessonOf(2).test_difficulty, '상');
    assert.equal(lessonOf(3).test_max_score, 12);
    assert.equal(lessonOf(3).test_difficulty, '하');

    s.api.saveLessonsBatch([{ lesson_date: TODAY, class_id: s.classId, student_id: p.students[2].student_id, attendance: '출석', test_status: '실시', test_score: 16 }]);
    assert.equal(lessonOf(2).test_own, 'Y', 'a save without test_own keeps the own paper');
    assert.equal(lessonOf(2).test_max_score, 20);

    const back = payload(s);
    s.api.saveTodaySession(back);
    assert.equal(lessonOf(2).test_own, '', 'saving without test_own returns to the class paper');
    assert.equal(lessonOf(2).test_title, '');
    assert.equal(lessonOf(2).test_max_score, 10);
  });

  it('refuses another paper without a max score', () => {
    const s = seeded();
    const before = JSON.stringify(s.store.readTable('Lessons'));
    const p = payload(s);
    p.students[1] = Object.assign({}, p.students[1], { test_own: 'Y', test_title: '보충', test_max_score: '' });
    const name = s.api.getTodayClassSession(TODAY, s.classId).students.find((st) => st.student_id === p.students[1].student_id).name;
    assert.throws(() => s.api.saveTodaySession(p), { message: name + ' 학생 시험지 만점을 입력해 주세요.' });
    assert.equal(JSON.stringify(s.store.readTable('Lessons')), before);
  });

  it('writes nothing when a row is invalid', () => {
    const s = seeded();
    const before = JSON.stringify([s.store.readTable('Lessons'), s.store.readTable('HomeworkChecks'), s.store.readTable('HomeworkItems'), s.store.readTable('ClassSessions')]);
    const p = payload(s);
    p.students[3].test_score = 'abc';
    assert.throws(() => s.api.saveTodaySession(p), /점수/);
    const p2 = payload(s, { session: { progress: 'x' } });
    p2.students.forEach((st) => { st.test_status = '실시'; });
    // session without max and no stored max for today → refuse
    assert.throws(() => s.api.saveTodaySession(p2), /만점/);
    assert.equal(JSON.stringify([s.store.readTable('Lessons'), s.store.readTable('HomeworkChecks'), s.store.readTable('HomeworkItems'), s.store.readTable('ClassSessions')]), before);
  });

  it('refuses a score above the max, on the class paper or another one', () => {
    const s = seeded();
    const before = JSON.stringify(s.store.readTable('Lessons'));
    const p = payload(s);
    p.students[1].test_score = 11;
    assert.throws(() => s.api.saveTodaySession(p), { message: '테스트 점수가 만점보다 클 수 없습니다.' });
    const p2 = payload(s);
    p2.students[2] = Object.assign({}, p2.students[2], { test_own: 'Y', test_max_score: '20', test_score: 25 });
    assert.throws(() => s.api.saveTodaySession(p2), { message: '테스트 점수가 만점보다 클 수 없습니다.' });
    assert.equal(JSON.stringify(s.store.readTable('Lessons')), before);
    const ok = payload(s);
    ok.students[1].test_score = 10;
    assert.equal(s.api.saveTodaySession(ok).saved_count, 4, 'a full score is fine');
  });

  it('refuses a student who is not on this class date, but keeps one already recorded off the roster', () => {
    const s = seeded();
    const roster = s.api.getTodayClassSession(TODAY, s.classId).students.map((st) => st.student_id);
    const outsider = s.store.readTable('Students').find((st) => !roster.includes(st.student_id));
    const before = JSON.stringify(s.store.readTable('Lessons'));
    const p = payload(s);
    p.students.push({ student_id: outsider.student_id, attendance: '출석', test_status: '미실시' });
    assert.throws(() => s.api.saveTodaySession(p), { message: '이 반 명단에 없는 학생입니다: ' + outsider.name });
    assert.equal(JSON.stringify(s.store.readTable('Lessons')), before);

    s.api.saveLesson({ lesson_date: TODAY, class_id: s.classId, student_id: outsider.student_id, attendance: '출석' });
    const listed = s.api.getTodayClassSession(TODAY, s.classId).students.find((st) => st.student_id === outsider.student_id);
    assert.equal(listed.off_roster, true);
    assert.equal(s.api.saveTodaySession(payload(s)).saved_count, 5, 'the off-roster row saves with the rest');
  });

  it('a batch save back on the class paper takes the class max and difficulty', () => {
    const s = seeded();
    const p = payload(s);
    p.students[2] = Object.assign({}, p.students[2], {
      test_own: 'Y', test_title: '심화 테스트', test_max_score: '20', test_difficulty: '상', test_score: 15
    });
    s.api.saveTodaySession(p);
    const sid = p.students[2].student_id;
    s.api.saveLessonsBatch([{ lesson_date: TODAY, class_id: s.classId, student_id: sid, attendance: '출석', test_status: '실시', test_score: 9, test_own: '' }]);
    const row = s.api.getLessons(TODAY, s.classId).find((l) => l.student_id === sid);
    assert.deepEqual([row.test_own, row.test_title, row.test_max_score, row.test_difficulty, row.test_score], ['', '', 10, '중', 9]);
  });

  it('a batch save back on the class paper ignores a stale own max and difficulty', () => {
    const s = seeded();
    const p = payload(s);
    p.students[2] = Object.assign({}, p.students[2], {
      test_own: 'Y', test_title: '심화 테스트', test_max_score: '20', test_difficulty: '상', test_score: 15
    });
    s.api.saveTodaySession(p);
    const sid = p.students[2].student_id;
    const back = (score) => s.api.saveLessonsBatch([{
      lesson_date: TODAY, class_id: s.classId, student_id: sid, attendance: '출석', test_status: '실시', test_score: score,
      test_own: '', test_max_score: 20, test_difficulty: '상'
    }]);
    assert.throws(() => back(15), { message: '테스트 점수가 만점보다 클 수 없습니다.' }, 'a score fitting only the stale max is refused');
    back(9);
    const row = s.api.getLessons(TODAY, s.classId).find((l) => l.student_id === sid);
    assert.deepEqual([row.test_own, row.test_title, row.test_max_score, row.test_difficulty, row.test_score], ['', '', 10, '중', 9]);
  });

  it('updateLesson back on the class paper takes the class max and difficulty', () => {
    const s = seeded();
    const p = payload(s);
    p.students[2] = Object.assign({}, p.students[2], {
      test_own: 'Y', test_title: '심화 테스트', test_max_score: '20', test_difficulty: '상', test_score: 15
    });
    s.api.saveTodaySession(p);
    const lessonOf = () => s.api.getLessons(TODAY, s.classId).find((l) => l.student_id === p.students[2].student_id);
    s.api.updateLesson({ lesson_id: lessonOf().lesson_id, test_score: 16 });
    assert.deepEqual([lessonOf().test_own, lessonOf().test_max_score, lessonOf().test_difficulty], ['Y', 20, '상'], 'an edit silent about the paper keeps it');
    s.api.updateLesson({ lesson_id: lessonOf().lesson_id, test_own: '', test_score: 7, test_max_score: 20, test_difficulty: '상' });
    const row = lessonOf();
    assert.deepEqual([row.test_own, row.test_title, row.test_max_score, row.test_difficulty, row.test_score], ['', '', 10, '중', 7]);
    assert.equal(s.api.getClassSession(TODAY, s.classId).test_difficulty, '중', 'stale own values never reach the class record');
  });

  it('refuses prior homework checks for a student outside the class', () => {
    const s = seeded();
    const roster = s.api.getTodayClassSession(TODAY, s.classId).students.map((st) => st.student_id);
    const outsider = s.store.readTable('Students').find((st) => !roster.includes(st.student_id));
    const before = JSON.stringify([s.store.readTable('Lessons'), s.store.readTable('HomeworkChecks')]);
    const p = payload(s);
    p.prior.checks.push({ item_id: p.prior.checks[0].item_id, student_id: outsider.student_id, status: 'A' });
    assert.throws(() => s.api.saveTodaySession(p), { message: '이 반 명단에 없는 학생입니다: ' + outsider.name });
    assert.equal(JSON.stringify([s.store.readTable('Lessons'), s.store.readTable('HomeworkChecks')]), before);
  });

  it('get→save→get round-trip keeps progress, prior checks, personal/replace and plan_done', () => {
    const s = seeded();
    s.api.saveClassPlan({
      class_id: s.classId,
      period_type: '일간',
      period_key: TODAY,
      title: '오늘 계획',
      content: '피타고라스'
    });
    const before = s.api.getTodayClassSession(TODAY, s.classId);
    assert.ok(before.prior_homework);
    assert.ok(before.daily_plan);
    const first = before.students[0].student_id;
    const second = before.students[1].student_id;
    const priorChecks = before.students.flatMap((st) =>
      (before.prior_homework.items || []).map((it) => ({
        item_id: it.item_id,
        student_id: st.student_id,
        status: st.student_id === second ? 'B' : 'A'
      }))
    );
    s.api.saveTodaySession({
      lesson_date: TODAY,
      class_id: s.classId,
      session: {
        progress: '11. 피타고라스 정리',
        content: '증명',
        test_title: '확인 테스트',
        test_max_score: '10',
        test_difficulty: '중'
      },
      prior: { assigned_date: before.prior_homework.assigned_date, checks: priorChecks },
      homework_items: [{ title: '교재 80~83쪽' }, { title: '오답 정리' }],
      plan_done_status: '일부',
      students: before.students.map((st, i) => ({
        student_id: st.student_id,
        attendance: i === 0 ? '결석' : '출석',
        test_status: i === 0 ? '미실시' : '실시',
        test_score: i === 0 ? '' : 8,
        concentration: i === 0 ? '' : 'A',
        homework_replace_class: st.student_id === first ? 'Y' : '',
        personal_homework: st.student_id === first
          ? [{ title: '대체숙제' }]
          : (st.student_id === second ? [{ title: '개인보충' }] : [])
      }))
    });
    const after = s.api.getTodayClassSession(TODAY, s.classId);
    assert.equal(after.session.progress, '11. 피타고라스 정리');
    assert.equal(after.daily_plan.done_status, '일부');
    assert.deepEqual(after.today_homework.items.map((it) => it.title), ['교재 80~83쪽', '오답 정리']);
    assert.equal(after.today_homework.replace_by_student[first], 'Y');
    assert.deepEqual(after.today_homework.personal_items_by_student[first].map((it) => it.title), ['대체숙제']);
    assert.deepEqual(after.today_homework.personal_items_by_student[second].map((it) => it.title), ['개인보충']);
    assert.equal(after.today_homework.replace_by_student[second], '');
    const lessonFirst = after.students.find((st) => st.student_id === first).lesson;
    const lessonSecond = after.students.find((st) => st.student_id === second).lesson;
    assert.equal(lessonFirst.homework, '대체숙제');
    assert.deepEqual(lessonSecond.homework.split('\n').sort(), ['교재 80~83쪽', '오답 정리', '개인보충'].sort());
    assert.equal(lessonSecond.assignment_completion, 'B');
    assert.equal(lessonFirst.progress, '11. 피타고라스 정리');
    const priorItemId = after.prior_homework.items[0].item_id;
    assert.equal(after.prior_homework.checks_by_student[second][priorItemId], 'B');
    // first was 결석 today: the A sent for them is not a grade, on the check or on the lesson.
    assert.equal(after.prior_homework.checks_by_student[first][priorItemId], '');
    assert.equal(lessonFirst.assignment_completion, 'ABSENT');
  });
});

describe('lesson validation', () => {
  it('refuses a test score above the max', () => {
    const base = { lesson_date: TODAY, student_id: 'S1', class_id: 'C1', test_status: '실시', test_max_score: 20 };
    assert.throws(() => LMS.validateLessonInput(Object.assign({}, base, { test_score: 25 })), { message: '테스트 점수가 만점보다 클 수 없습니다.' });
    assert.equal(LMS.validateLessonInput(Object.assign({}, base, { test_score: 20 })).test_score, 20);
  });

  it('refuses a negative test score', () => {
    const base = { lesson_date: TODAY, student_id: 'S1', class_id: 'C1', test_status: '실시', test_max_score: 20 };
    assert.throws(() => LMS.validateLessonInput(Object.assign({}, base, { test_score: -1 })), { message: '테스트 점수는 0 이상이어야 합니다.' });
    assert.equal(LMS.validateLessonInput(Object.assign({}, base, { test_score: 0 })).test_score, 0);
  });
});

describe('today views', () => {
  it('session reports meeting info and last progress', () => {
    const s = seeded();
    const ses = s.api.getTodayClassSession(TODAY, s.classId);
    assert.equal(ses.meets, true);
    assert.equal(ses.prev_meeting, '2026-10-21');
    assert.equal(ses.next_meeting, '2026-10-28');
    assert.equal(ses.last_progress.date, '2026-10-21');
    const off = s.api.getTodayClassSession('2026-10-27', s.classId);
    assert.equal(off.meets, false);
  });

  it('board lists classes by time, follow-up tasks and soon exams', () => {
    const s = seeded();
    const sid = s.demo.students[0].student_id;
    s.api.saveCounselingNote({ student_id: sid, kind: '학부모', counsel_date: '2026-10-20', content: 'x', follow_up_date: TODAY });
    s.api.saveSchoolExam({ school_year: '2026', semester: '2', exam_type: '기말', school: '한빛중학교', grade: '중2', exam_date: '2026-10-30' });
    const b = s.api.getTodayBoard(TODAY);
    assert.deepEqual(b.classes.map((c) => c.start_time), ['18:00', '20:00']);
    assert.ok(b.tasks.some((t) => t.kind === 'counsel_parent'));
    assert.ok(b.tasks.every((t) => t.kind !== 'homework_check'));
    assert.equal(b.exams_soon.length, 1);
    assert.equal(b.week.length, 7);
  });

  it('soon exams follow the math exam D-day, not the first exam day', () => {
    const s = seeded();
    const exam = { school_year: '2026', semester: '2', exam_type: '기말', school: '한빛중학교', grade: '중2' };
    s.api.saveSchoolExam({ ...exam, exam_date: '2026-10-30', exam_end_date: '2026-11-06', math_exam_date: '2026-11-05' });
    assert.equal(s.api.getTodayBoard(TODAY).exams_soon.length, 0, 'starts in 4 days but math is D-10');
    s.api.saveSchoolExam({ ...exam, exam_date: '2026-10-30', exam_end_date: '2026-11-06', math_exam_date: '2026-11-02' });
    assert.deepEqual(s.api.getTodayBoard(TODAY).exams_soon.map((x) => x.d_day), [7]);
    s.api.saveSchoolExam({ ...exam, exam_date: '2026-10-22', exam_end_date: '2026-11-06', math_exam_date: '2026-11-05' });
    const [inProgress] = s.api.getTodayBoard(TODAY).exams_soon;
    assert.deepEqual([inProgress.in_progress, inProgress.d_day], [true, 10], 'in progress stays listed');
  });
});

describe('tasks by date', () => {
  const counselTask = (s, followUp) => {
    const sid = s.demo.students[0].student_id;
    const note = s.api.saveCounselingNote({ student_id: sid, kind: '학부모', counsel_date: '2026-10-20', content: 'x', follow_up_date: followUp });
    return s.store.readTable('Tasks').find((t) => t.task_id === note.follow_up_task_id);
  };

  it('a task added by hand shows on its date as manual, with its due date', () => {
    const s = seeded();
    const sid = s.demo.students[0].student_id;
    const task = s.api.saveTask({ due_date: '2026-10-28', kind: 'admin', title: '교재 주문', memo: '2권', student_id: sid, class_id: s.classId });
    const item = s.api.getTodayBoard('2026-10-28').tasks.find((t) => t.task_id === task.task_id);
    assert.equal(item.source, 'manual');
    assert.equal(item.due_date, '2026-10-28');
    assert.equal(item.title, '교재 주문');
    assert.equal(item.student_id, sid);
    assert.ok(!s.api.getTodayBoard(TODAY).tasks.some((t) => t.task_id === task.task_id), 'not on another date');
  });

  it('a manual 과제 확인 task is not hidden with the automatic homework checks', () => {
    const s = seeded();
    const task = s.api.saveTask({ due_date: '2026-10-28', kind: 'homework_check', title: '숙제 확인' });
    assert.ok(s.api.getTodayBoard('2026-10-28').tasks.some((t) => t.task_id === task.task_id));
  });

  it('a counseling follow-up keeps its source on the board', () => {
    const s = seeded();
    const task = counselTask(s, TODAY);
    const item = s.api.getTodayBoard(TODAY).tasks.find((t) => t.task_id === task.task_id);
    assert.equal(item.source, 'counseling');
  });

  it('an open task from a past date shows as overdue today', () => {
    const s = seeded();
    const task = s.api.saveTask({ due_date: '2026-10-22', kind: 'other', title: '지난 할 일' });
    const done = s.api.saveTask({ due_date: '2026-10-22', kind: 'other', title: '끝난 할 일', status: '완료' });
    const overdue = s.api.getTodayBoard(TODAY).overdue_tasks;
    const item = overdue.find((t) => t.task_id === task.task_id);
    assert.equal(item.source, 'manual');
    assert.equal(item.due_date, '2026-10-22');
    assert.ok(!overdue.some((t) => t.task_id === done.task_id));
    assert.deepEqual(s.api.getTodayBoard('2026-10-27').overdue_tasks, [], 'only on today');
  });

  it('an overdue task keeps its class link on the board', () => {
    const s = seeded();
    const task = s.api.saveTask({ due_date: '2026-10-22', kind: 'other', title: '반 할 일', class_id: s.classId });
    const item = s.api.getTodayBoard(TODAY).overdue_tasks.find((t) => t.task_id === task.task_id);
    const cls = s.store.readTable('Classes').find((c) => c.class_id === s.classId);
    assert.equal(item.class_id, s.classId);
    assert.equal(item.class_name, cls.class_name);
  });

  it('deleteTask removes a manual task but refuses a counseling one', () => {
    const s = seeded();
    const task = s.api.saveTask({ due_date: TODAY, kind: 'other', title: '지울 할 일' });
    assert.deepEqual(s.api.deleteTask(task.task_id), { task_id: task.task_id, deleted: true });
    assert.ok(!s.store.readTable('Tasks').some((t) => t.task_id === task.task_id));
    assert.throws(() => s.api.deleteTask(task.task_id), { message: '할 일을 찾을 수 없습니다.' });

    const counsel = counselTask(s, TODAY);
    const before = JSON.stringify(s.store.readTable('Tasks'));
    assert.throws(() => s.api.deleteTask(counsel.task_id), { message: '상담일지에서 수정해 주세요.' });
    assert.throws(() => s.api.saveTask({ task_id: counsel.task_id, due_date: TODAY, kind: 'other', title: '바꿈' }), { message: '상담일지에서 수정해 주세요.' });
    assert.equal(JSON.stringify(s.store.readTable('Tasks')), before);
  });

  it('getTaskCounts counts only open tasks per date in the range', () => {
    const s = seeded();
    const base = s.api.getTaskCounts('2026-10-26', '2026-11-01');
    const add = (due, status) => s.api.saveTask({ due_date: due, kind: 'other', title: 't', status });
    add('2026-10-27');
    add('2026-10-27');
    add('2026-10-28', '완료');
    add('2026-10-29', '취소');
    add('2026-11-02');
    counselTask(s, '2026-10-30');
    const counts = s.api.getTaskCounts('2026-10-26', '2026-11-01');
    const delta = (d) => (counts[d] || 0) - (base[d] || 0);
    assert.equal(delta('2026-10-27'), 2);
    assert.equal(delta('2026-10-28'), 0);
    assert.equal(delta('2026-10-29'), 0);
    assert.equal(delta('2026-10-30'), 1, 'counseling follow-ups count too');
    assert.equal(counts['2026-11-02'], undefined, 'outside the range');
    assert.throws(() => s.api.getTaskCounts('x', '2026-11-01'), { message: '날짜 형식이 올바르지 않습니다.' });
  });

  it('the week strip counts come with the board, open tasks included', () => {
    const s = seeded();
    s.api.saveTask({ due_date: '2026-10-28', kind: 'other', title: 't' });
    s.api.saveTask({ due_date: '2026-10-28', kind: 'other', title: 'done', status: '완료' });
    counselTask(s, '2026-10-30');
    const b = s.api.getTodayBoard('2026-10-28');
    const counts = s.api.getTaskCounts('2026-10-26', '2026-11-01');
    assert.deepEqual(b.week.map((d) => d.date), ['2026-10-26', '2026-10-27', '2026-10-28', '2026-10-29', '2026-10-30', '2026-10-31', '2026-11-01']);
    assert.deepEqual(b.week.map((d) => d.weekday), LMS.WEEKDAYS);
    assert.deepEqual(b.week.map((d) => d.task_count), b.week.map((d) => counts[d.date] || 0));
    assert.ok(b.week.find((d) => d.date === '2026-10-30').task_count >= 1);
    const cal = s.api.getCalendar('2026-10-26', '2026-11-01').events;
    b.week.forEach((d) => {
      const day = cal.filter((ev) => ev.date === d.date);
      assert.equal(d.class_count, day.filter((ev) => ev.event_type === '정규' || ev.event_type === '시험대비').length, d.date);
      assert.equal(d.makeup_count, day.length - d.class_count, d.date);
    });
  });
});

describe('task rules', () => {
  it('only counseling follow-ups are protected; a missing source means manual', () => {
    assert.equal(LMS.taskSource({}), 'manual');
    assert.equal(LMS.taskSource({ source: 'counseling' }), 'counseling');
    assert.equal(LMS.isTaskEditable({ source: '' }), true);
    assert.equal(LMS.isTaskEditable({ source: 'manual' }), true);
    assert.equal(LMS.isTaskEditable({ source: 'counseling' }), false);
    const row = { source: 'manual' };
    assert.equal(LMS.assertTaskEditable(row), row);
    assert.throws(() => LMS.assertTaskEditable({ source: 'counseling' }), { message: '상담일지에서 수정해 주세요.' });
    assert.throws(() => LMS.assertTaskEditable({ source: 'counseling' }, '다른 안내'), { message: '다른 안내' });
  });

  it('a task is overdue only while open and due before the date', () => {
    assert.equal(LMS.isTaskOverdue({ status: '예정', due_date: '2026-10-25' }, TODAY), true);
    assert.equal(LMS.isTaskOverdue({ status: '예정', due_date: TODAY }, TODAY), false);
    assert.equal(LMS.isTaskOverdue({ status: '완료', due_date: '2026-10-25' }, TODAY), false);
    assert.equal(LMS.isTaskOverdue({ status: '취소', due_date: '2026-10-25' }, TODAY), false);
  });

  it('taskItem is the one task row shape', () => {
    const students = [{ student_id: 'STU-1', name: '김하늘' }];
    const classes = [{ class_id: 'CLS-1', class_name: '중2 A반' }];
    const row = { task_id: 'TSK-1', due_date: '2026-10-25', kind: 'admin', title: '교재', memo: '', student_id: 'STU-1', class_id: 'CLS-1', status: '예정', source: '', created_at: 'x' };
    assert.deepEqual(LMS.taskItem(row, students, classes, TODAY), {
      id: 'TSK-1', task_id: 'TSK-1', source: 'manual', kind: 'admin', title: '교재', status: '예정', due_date: '2026-10-25',
      student_id: 'STU-1', student_name: '김하늘', class_id: 'CLS-1', class_name: '중2 A반', memo: '',
      action: 'edit_task', editable: true, overdue: true
    });
    const bare = LMS.taskItem({ task_id: 'TSK-2', due_date: TODAY, kind: 'other', title: 't', status: '예정', source: 'counseling' }, students, classes, TODAY);
    assert.deepEqual([bare.student_id, bare.student_name, bare.class_id, bare.class_name, bare.memo], ['', '', '', '', '']);
    assert.deepEqual([bare.editable, bare.overdue], [false, false]);
  });

  it('the board lists today and overdue tasks in the same shape with server flags', () => {
    const s = seeded();
    const sid = s.demo.students[0].student_id;
    s.api.saveTask({ due_date: '2026-10-22', kind: 'other', title: '지난 할 일', student_id: sid });
    s.api.saveTask({ due_date: TODAY, kind: 'other', title: '오늘 할 일' });
    const counsel = s.api.saveCounselingNote({ student_id: sid, kind: '학부모', counsel_date: '2026-10-20', content: 'x', follow_up_date: TODAY });
    const b = s.api.getTodayBoard(TODAY);
    const overdue = b.overdue_tasks.find((t) => t.title === '지난 할 일');
    const today = b.tasks.find((t) => t.title === '오늘 할 일');
    const follow = b.tasks.find((t) => t.task_id === counsel.follow_up_task_id);
    assert.deepEqual(Object.keys(overdue).sort(), Object.keys(today).sort());
    assert.deepEqual([overdue.overdue, overdue.editable], [true, true]);
    assert.deepEqual([today.overdue, today.editable], [false, true]);
    assert.deepEqual([follow.source, follow.editable], ['counseling', false]);
    const past = s.api.getTodayBoard('2026-10-22').tasks.find((t) => t.title === '지난 할 일');
    assert.equal(past.overdue, false, 'not marked on its own date');
  });

  it('the AI task actions refuse a counseling follow-up through the same rule', () => {
    const s = seeded();
    const sid = s.demo.students[0].student_id;
    const note = s.api.saveCounselingNote({ student_id: sid, kind: '학부모', counsel_date: '2026-10-20', content: 'x', follow_up_date: TODAY });
    const hint = /상담일지\(update_counseling\)에서 수정해 주세요/;
    assert.throws(() => s.api.previewAgentAction('update_task', { task_id: note.follow_up_task_id, title: '바꿈' }), hint);
    assert.throws(() => s.api.previewAgentAction('delete_task', { task_id: note.follow_up_task_id }), hint);
    assert.equal(s.api.previewAgentAction('update_task_status', { task_id: note.follow_up_task_id, status: '완료' }).after, '완료');
  });
});

describe('getCalendarView', () => {
  const START = '2026-10-26';
  const END = '2026-11-01';
  const exam = { school_year: '2026', semester: '2', exam_type: '기말', grade: '중2', school: '한빛중학교' };
  const on = (view, date) => view.events.filter((e) => e.date === date);

  it('merges classes, makeups, tasks and school exams in day order', () => {
    const s = seeded();
    s.api.saveMakeupSession({ kind: '반', class_id: s.classId, makeup_date: '2026-10-28', start_time: '20:30', end_time: '21:30' });
    s.api.saveTask({ due_date: '2026-10-28', kind: 'other', title: '교재 주문' });
    s.api.saveSchoolExam({ ...exam, exam_date: '2026-10-28', exam_end_date: '2026-10-28' });
    const view = s.api.getCalendarView(START, END);
    assert.deepEqual([view.start, view.end], [START, END]);
    const wed = on(view, '2026-10-28');
    assert.deepEqual(wed.map((e) => e.type).filter((t, i, a) => a.indexOf(t) === i), ['exam', 'class', 'makeup', 'task']);
    assert.ok(wed.filter((e) => e.type === 'class').length >= 1);
    const makeup = wed.find((e) => e.type === 'makeup');
    assert.deepEqual([makeup.sub, makeup.start_time, makeup.class_id], ['반보강', '20:30', s.classId]);
    assert.ok(makeup.makeup_id);
    const task = wed.find((e) => e.type === 'task');
    assert.deepEqual([task.title, task.status, task.done, task.start_time], ['교재 주문', '예정', false, '']);
    const ex = wed.find((e) => e.type === 'exam');
    assert.equal(ex.title, '한빛중학교 중2 2학기 기말고사');
    assert.ok(ex.school_exam_id && ex.d_day_label);
    assert.ok(ex.student_count >= 1);
    const dates = view.events.map((e) => e.date);
    assert.deepEqual(dates, dates.slice().sort());
    assert.ok(view.events.every((e) => e.date >= START && e.date <= END));
    const classes = view.events.filter((e) => e.type === 'class');
    assert.ok(classes.some((e) => e.class_id === s.classId && e.date === START));
  });

  it('marks finished tasks as done', () => {
    const s = seeded();
    s.api.saveTask({ due_date: '2026-10-27', kind: 'other', title: '끝난 일', status: '완료' });
    const task = on(s.api.getCalendarView(START, END), '2026-10-27').find((e) => e.type === 'task');
    assert.deepEqual([task.status, task.done], ['완료', true]);
  });

  it('leaves out cancelled makeups, cancelled tasks and cancelled class days', () => {
    const s = seeded();
    const kept = s.api.saveMakeupSession({ kind: '반', class_id: s.classId, makeup_date: '2026-10-27', start_time: '17:00', end_time: '18:00' });
    const dropped = s.api.saveMakeupSession({ kind: '반', class_id: s.classId, makeup_date: '2026-10-29', start_time: '17:00', end_time: '18:00' });
    const row = s.api.getMakeupSession(dropped.sessions ? dropped.sessions[0].makeup_id : dropped.makeup_id);
    s.api.updateMakeupSession({ ...row, student_ids: [], status: '취소' });
    s.api.saveTask({ due_date: '2026-10-27', kind: 'other', title: '취소된 일', status: '취소' });
    const before = s.api.getCalendarView(START, END).events.filter((e) => e.type === 'class' && e.class_id === s.classId && e.date === '2026-10-28');
    assert.equal(before.length, 1);
    s.api.cancelClassDate({ class_id: s.classId, date: '2026-10-28', reason: '학교 행사' });
    const view = s.api.getCalendarView(START, END);
    assert.equal(view.events.filter((e) => e.type === 'makeup').length, 1);
    assert.ok(kept);
    assert.ok(!view.events.some((e) => e.title === '취소된 일'));
    assert.ok(!view.events.some((e) => e.type === 'class' && e.class_id === s.classId && e.date === '2026-10-28'));
    assert.ok(view.events.some((e) => e.type === 'class' && e.class_id === s.classId && e.date === START), 'other days stay');
  });

  it('spreads a multi-day exam over its days and clips it to the range', () => {
    const s = seeded();
    s.api.saveSchoolExam({ ...exam, exam_date: '2026-10-28', exam_end_date: '2026-10-30', math_exam_date: '2026-10-29' });
    const exams = s.api.getCalendarView(START, END).events.filter((e) => e.type === 'exam');
    assert.deepEqual(exams.map((e) => e.date), ['2026-10-28', '2026-10-29', '2026-10-30']);
    assert.deepEqual(exams.map((e) => e.is_math_day), [false, true, false]);
    assert.equal(new Set(exams.map((e) => e.school_exam_id)).size, 1);
    const hanbit = (v) => v.events.filter((e) => e.type === 'exam' && e.title.startsWith('한빛중학교 중2'));
    const clipped = hanbit(s.api.getCalendarView('2026-10-29', '2026-11-04'));
    assert.deepEqual(clipped.map((e) => e.date), ['2026-10-29', '2026-10-30']);
    assert.deepEqual(hanbit(s.api.getCalendarView('2026-10-31', '2026-11-04')), []);
  });

  describe('exam day labels', () => {
    const labels = (view) => view.events.filter((e) => e.type === 'exam')
      .map((e) => [e.date, e.day_label, e.d_day_label, e.d_day_tone]);

    it('puts the D-day only on the math day of a multi-day exam and numbers the days', () => {
      const s = seeded();
      s.api.saveSchoolExam({ ...exam, exam_date: '2026-10-28', exam_end_date: '2026-10-30', math_exam_date: '2026-10-29' });
      assert.deepEqual(labels(s.api.getCalendarView(START, END)), [
        ['2026-10-28', '1일차', '', ''],
        ['2026-10-29', '2일차', 'D-3', 'danger'],
        ['2026-10-30', '3일차', '', '']
      ]);
    });

    it('counts a multi-day exam without a math day from its first day', () => {
      const s = seeded();
      s.api.saveSchoolExam({ ...exam, exam_date: '2026-10-28', exam_end_date: '2026-10-29' });
      assert.deepEqual(labels(s.api.getCalendarView(START, END)), [
        ['2026-10-28', '1일차', 'D-2', 'danger'],
        ['2026-10-29', '2일차', '', '']
      ]);
    });

    it('labels a one-day exam with plain D-day words and no day number', () => {
      const s = seeded();
      s.api.saveSchoolExam({ ...exam, exam_date: TODAY, exam_end_date: TODAY });
      assert.deepEqual(labels(s.api.getCalendarView(START, END)), [[TODAY, '', 'D-day', 'danger']]);
      const far = seeded();
      far.api.saveSchoolExam({ ...exam, exam_date: '2026-11-10', exam_end_date: '2026-11-10' });
      assert.deepEqual(labels(far.api.getCalendarView('2026-11-09', '2026-11-14')), [['2026-11-10', '', 'D-15', 'amber']],
        'a browsed month counts from today to that exam day, not to the cell');
    });

    it('shows no stale D-day on days that are already past', () => {
      const s = seeded();
      s.api.saveSchoolExam({ ...exam, exam_date: '2026-10-20', exam_end_date: '2026-10-22', math_exam_date: '2026-10-21' });
      assert.deepEqual(labels(s.api.getCalendarView('2026-10-19', '2026-10-25')), [
        ['2026-10-20', '1일차', '', 'muted'],
        ['2026-10-21', '2일차', '', 'muted'],
        ['2026-10-22', '3일차', '', 'muted']
      ]);
    });

    it('marks today as 시험 중 inside a running exam, past days muted and the math day still counting down', () => {
      const s = seeded();
      s.api.saveSchoolExam({ ...exam, exam_date: '2026-10-25', exam_end_date: '2026-10-28', math_exam_date: '2026-10-27' });
      assert.deepEqual(labels(s.api.getCalendarView('2026-10-24', '2026-10-30')), [
        ['2026-10-25', '1일차', '', 'muted'],
        ['2026-10-26', '2일차', '시험 중', 'danger'],
        ['2026-10-27', '3일차', 'D-1', 'danger'],
        ['2026-10-28', '4일차', '', '']
      ]);
    });
  });

  it('shows only exams of schools with enrolled students', () => {
    const s = seeded();
    s.api.saveSchoolExam({ ...exam, school: '아무도없는중학교', exam_date: '2026-10-28', exam_end_date: '2026-10-28' });
    s.api.saveSchoolExam({ ...exam, exam_type: '중간', exam_date: '2026-10-29', exam_end_date: '2026-10-29' });
    const exams = s.api.getCalendarView(START, END).events.filter((e) => e.type === 'exam');
    assert.deepEqual(exams.map((e) => e.date), ['2026-10-29']);
    assert.match(exams[0].title, /한빛중학교 중2/);
  });

  it('rejects bad ranges', () => {
    const s = seeded();
    assert.throws(() => s.api.getCalendarView('x', END), { message: '날짜 형식이 올바르지 않습니다.' });
    assert.throws(() => s.api.getCalendarView(START, ''), { message: '날짜 형식이 올바르지 않습니다.' });
    assert.throws(() => s.api.getCalendarView(END, START), { message: '시작일이 종료일보다 뒤입니다.' });
    assert.throws(() => s.api.getCalendarView('2026-10-01', '2026-11-12'), /42일/);
    assert.doesNotThrow(() => s.api.getCalendarView('2026-10-01', '2026-11-11'));
  });
});
