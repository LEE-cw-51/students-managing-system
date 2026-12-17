/**
 * Class assignments (StudentClasses): who is in a class, which classes a student attends, and every
 * change to those rows (regular assignments and exam-prep placements). Resume dates of exam periods
 * belong to the exam period module (09_ExamPeriods.js). After a placement or overlapping regular
 * assignment change, this module notifies via ctx.onPlacementChanged(periodId) (internal port);
 * createService binds that to ExamPeriods.recomputeResume after both modules exist.
 * Terms follow GLOSSARY.md (다니는 반, 시작 예정 반, 열린 정규 배정, 반 구성원, 수업 기록 대상, 미배정).
 * Server-only: reads tables, so it is not imported by the browser.
 */
var LMS = (typeof LMS !== 'undefined') ? LMS : {};
if (typeof module !== 'undefined' && module.exports && typeof require === 'function') {
  LMS = require('./00_Core.js');
}

/**
 * ctx: { table(name) → rows, saveTable(name, rows), today() → 'YYYY-MM-DD', now() → timestamp,
 * nextIds(prefix, count), onPlacementChanged(periodId)?, schoolExamLastDay(period, schoolKey)? }.
 * onPlacementChanged is the resume-date notification port; schoolExamLastDay (from ExamPeriods)
 * fills omitted temp end dates. Leave either out when no exam period module is attached. Every
 * query reads the tables again, so results follow saveTable and in-place row edits within the
 * same service instance.
 * A blank date means today. Unknown ids give empty query results; commands throw. Callers run
 * commands inside the service transaction. check.<command> answers whether a command would go
 * through, with the message it would throw.
 */
LMS.createAssignments = function (ctx) {
  var table = ctx.table;
  var saveTable = ctx.saveTable;

  function dateOr(date) {
    return LMS.toStr(date) || ctx.today();
  }

  function same(a, b) {
    return LMS.toStr(a) === LMS.toStr(b);
  }

  function byName(a, b) {
    return LMS.toStr(a.name).localeCompare(LMS.toStr(b.name), 'ko');
  }

  function byStart(a, b) {
    return LMS.toStr(a.start_date).localeCompare(LMS.toStr(b.start_date));
  }

  /** A 종료 row without an end date never covered any day. */
  function dead(rel) {
    return LMS.toStr(rel.status) === '종료' && !LMS.toStr(rel.end_date);
  }

  /** Regular = not a temporary placement and not in an exam-prep class. */
  function isRegular(rel, classes) {
    if (LMS.toStr(rel.status) === '임시') return false;
    var c = LMS.findById(classes, 'class_id', rel.class_id);
    return !c || LMS.toStr(c.class_type) !== '시험대비';
  }

  function relsOfStudent(studentId) {
    return table('StudentClasses').filter(function (r) { return same(r.student_id, studentId); });
  }

  /** Temporary placements that take students out of this class on the date. */
  function awayFrom(classId, date) {
    var d = dateOr(date);
    return table('StudentClasses').filter(function (r) {
      return LMS.toStr(r.status) === '임시' && same(r.source_class_id, classId) && LMS.relActiveOn(r, d);
    });
  }

  /**
   * 반 구성원: students whose (regular or temporary) assignment covers the date, minus those away
   * in an exam-prep class. 휴원 stays in; 퇴원 only on past dates of an assignment closed with an end date.
   */
  function members(classId, date) {
    var d = dateOr(date);
    var students = table('Students');
    var away = {};
    awayFrom(classId, d).forEach(function (r) { away[LMS.toStr(r.student_id)] = true; });
    var seen = {};
    return table('StudentClasses').filter(function (r) {
      if (!same(r.class_id, classId) || !LMS.relActiveOn(r, d)) return false;
      return LMS.toStr(r.status) === '임시' || !away[LMS.toStr(r.student_id)];
    }).map(function (r) {
      var s = LMS.findById(students, 'student_id', r.student_id);
      if (!s || seen[s.student_id]) return null;
      if (LMS.toStr(s.status) === '퇴원' && (LMS.toStr(r.status) !== '종료' || !LMS.toStr(r.end_date))) return null;
      seen[s.student_id] = true;
      return s;
    }).filter(Boolean).sort(byName);
  }

  /**
   * 수업 기록 대상: members minus 휴원, who come back separately as onLeave. 퇴원 students are
   * already limited by members to past dates they attended, so those dates keep them.
   */
  function recordTargets(classId, date) {
    var all = members(classId, date);
    var onLeave = function (s) { return LMS.toStr(s.status) === '휴원'; };
    return {
      students: all.filter(function (s) { return !onLeave(s); }),
      onLeave: all.filter(onLeave)
    };
  }

  /** Student ids with an assignment in the class at some point in [from, to]. */
  function membersDuring(classId, from, to) {
    var ids = {};
    table('StudentClasses').forEach(function (r) {
      if (!same(r.class_id, classId) || dead(r)) return;
      if (LMS.rangesOverlap(r.start_date, r.end_date, from, to)) ids[LMS.toStr(r.student_id)] = true;
    });
    return Object.keys(ids);
  }

  /** 다니는 반: assignment rows (regular or temporary) covering the date. */
  function attending(studentId, date) {
    var d = dateOr(date);
    return relsOfStudent(studentId).filter(function (r) { return LMS.relActiveOn(r, d); });
  }

  /** Whether an assignment (regular or temporary) puts the student in the class on the date. */
  function inClassOn(studentId, classId, date) {
    var d = dateOr(date);
    return relsOfStudent(studentId).some(function (r) { return same(r.class_id, classId) && LMS.relActiveOn(r, d); });
  }

  /** Every assignment row of the student, latest start first. */
  function history(studentId) {
    return relsOfStudent(studentId).sort(function (a, b) { return byStart(b, a); });
  }

  /** Temporary placements in any of the (exam-prep) classes. */
  function tempPlacements(classIds) {
    var ids = (classIds || []).map(LMS.toStr);
    return table('StudentClasses').filter(function (r) {
      return LMS.toStr(r.status) === '임시' && ids.indexOf(LMS.toStr(r.class_id)) !== -1;
    });
  }

  /** 시작 예정 반: open assignments that start after the date. */
  function upcoming(studentId, date) {
    var d = dateOr(date);
    return relsOfStudent(studentId).filter(function (r) {
      return LMS.toStr(r.status) === '현재' && LMS.toStr(r.start_date) > d;
    });
  }

  /** 미배정: a 재원 student with no class on the date and none booked. */
  function isUnassigned(student, date) {
    if (!student || LMS.toStr(student.status) !== '재원') return false;
    return !attending(student.student_id, date).length && !upcoming(student.student_id, date).length;
  }

  /** 열린 정규 배정: regular assignments not ended yet (booked ones included). Targets of move / close / start change. */
  function openRegular(studentId) {
    var classes = table('Classes');
    return relsOfStudent(studentId).filter(function (r) {
      return LMS.toStr(r.status) === '현재' && isRegular(r, classes);
    });
  }

  /** The student's earliest regular assignment (null when none). */
  function firstRegular(studentId) {
    var classes = table('Classes');
    return relsOfStudent(studentId).filter(function (r) {
      return !dead(r) && isRegular(r, classes);
    }).sort(byStart)[0] || null;
  }

  /** Regular class ids the student attends at some point within [from, to]. */
  function regularClassIdsDuring(studentId, from, to) {
    var classes = table('Classes');
    return relsOfStudent(studentId).filter(function (r) {
      if (dead(r) || LMS.toStr(r.status) === '임시') return false;
      var c = LMS.findById(classes, 'class_id', r.class_id);
      if (!c || LMS.toStr(c.class_type) === '시험대비') return false;
      return LMS.rangesOverlap(r.start_date, r.end_date, from, to);
    }).map(function (r) { return LMS.toStr(r.class_id); });
  }

  /**
   * Every assignment row of a class split for the class screen: current (covers the date, not 퇴원),
   * upcoming (booked to start later), past (the rest).
   */
  function classPlacements(classId, date) {
    var d = dateOr(date);
    var students = table('Students');
    var current = [];
    var booked = [];
    var past = [];
    table('StudentClasses').forEach(function (r) {
      if (!same(r.class_id, classId)) return;
      var s = LMS.findById(students, 'student_id', r.student_id);
      var withdrawn = !!s && LMS.toStr(s.status) === '퇴원';
      if (LMS.relActiveOn(r, d) && !withdrawn) current.push(r);
      else if (LMS.toStr(r.status) === '현재' && LMS.toStr(r.start_date) > d && !withdrawn) booked.push(r);
      else past.push(r);
    });
    return { current: current, upcoming: booked, past: past };
  }

  // ----- Changes -----

  function now() {
    return ctx.now();
  }

  function saveRels() {
    saveTable('StudentClasses', table('StudentClasses'));
  }

  var NO_STUDENT = '학생 정보를 찾을 수 없습니다.';
  var NO_CLASS = '반 정보를 찾을 수 없습니다.';
  var NO_PERIOD = '시험대비 기간을 찾을 수 없습니다.';

  function findStudent(studentId) {
    return LMS.findById(table('Students'), 'student_id', studentId);
  }

  function findClass(classId) {
    return LMS.findById(table('Classes'), 'class_id', classId);
  }

  function findPeriod(periodId) {
    return LMS.findById(table('ExamPeriods'), 'exam_period_id', periodId);
  }

  function requireClass(classId) {
    var row = findClass(classId);
    if (!row) throw new Error(NO_CLASS);
    return row;
  }

  /**
   * Commands are a plan (every check, no writes) and the change. A plan is { problem } when the
   * change is refused, else problem '' with the resolved rows and values. check.* returns plans'
   * problems, so a check and its command never disagree.
   */
  function refused(problem) {
    return { problem: problem };
  }

  function checked(plan) {
    if (plan.problem) throw new Error(plan.problem);
    return plan;
  }

  /** First lesson date of the student in the class on or after `from` ('' when none). */
  function lessonOnOrAfter(studentId, classId, from) {
    return table('Lessons').filter(function (l) {
      return same(l.student_id, studentId) && same(l.class_id, classId) && LMS.toStr(l.lesson_date) >= from;
    }).map(function (l) { return LMS.toStr(l.lesson_date); }).sort()[0] || '';
  }

  /** Last lesson date of the student in the class ('' when none). */
  function lastLessonIn(studentId, classId) {
    return table('Lessons').filter(function (l) {
      return same(l.student_id, studentId) && same(l.class_id, classId);
    }).map(function (l) { return LMS.toStr(l.lesson_date); }).sort().pop() || '';
  }

  /**
   * End a current assignment because the student left or the class closed: the last day is
   * yesterday, or the last lesson recorded in that class when it is later. Changes the row in place.
   */
  function endForClosing(rel, lastDay) {
    var end = lastDay || LMS.addDays(ctx.today(), -1);
    var last = lastLessonIn(rel.student_id, rel.class_id);
    if (last > end) end = last;
    if (end < LMS.toStr(rel.start_date)) end = LMS.toStr(rel.start_date);
    rel.end_date = end;
    rel.status = '종료';
    rel.updated_at = now();
  }

  /** Another assignment of the student in the same class whose period overlaps [start, end] (null when none). */
  function sameClassOverlap(studentId, classId, start, end, ignoreId) {
    return table('StudentClasses').filter(function (r) {
      if (same(r.id, ignoreId) || LMS.toStr(r.status) === '임시') return false;
      if (!same(r.student_id, studentId) || !same(r.class_id, classId)) return false;
      if (dead(r)) return false;
      return LMS.rangesOverlap(r.start_date, r.end_date, start, end);
    })[0] || null;
  }

  /**
   * Notify the resume-date port (ExamPeriods.recomputeResume when wired). Prefer
   * ctx.onPlacementChanged; ctx.resumeStale remains as a legacy alias for older tests.
   */
  function notifyPlacementChanged(periodId) {
    var fn = ctx.onPlacementChanged || ctx.resumeStale;
    if (fn) fn(LMS.toStr(periodId));
  }

  function periodOfClass(classId) {
    var cls = LMS.findById(table('Classes'), 'class_id', classId);
    return cls && cls.exam_period_id ? LMS.toStr(cls.exam_period_id) : '';
  }

  /**
   * After regular assignments change ([{ student_id, start, end }] = the ranges they covered): placements
   * whose source class the student no longer attends in that range point at one they do (kept when
   * there is none), and resume dates of overlapping periods are recomputed.
   */
  function syncExamPrep(changes) {
    var rels = table('StudentClasses');
    var touched = {};
    var changed = false;
    var ts = now();
    changes.forEach(function (c) {
      rels.forEach(function (r) {
        if (LMS.toStr(r.status) !== '임시' || !same(r.student_id, c.student_id)) return;
        var sources = regularClassIdsDuring(r.student_id, r.start_date, r.end_date);
        if (!sources.length || sources.indexOf(LMS.toStr(r.source_class_id)) !== -1) return;
        r.source_class_id = sources[0];
        r.updated_at = ts;
        changed = true;
        var pid = periodOfClass(r.class_id);
        if (pid) touched[pid] = true;
      });
      table('ExamPeriods').forEach(function (p) {
        if (LMS.rangesOverlap(p.start_date, p.end_date, c.start, c.end)) touched[LMS.toStr(p.exam_period_id)] = true;
      });
    });
    if (changed) saveRels();
    Object.keys(touched).forEach(notifyPlacementChanged);
  }

  /**
   * The student stopped attending `sourceClassId` after `lastDay` (every class on withdrawal, with a
   * blank source). Their placements away from it that run past lastDay: point at another regular class
   * attended then (not on withdrawal), else end on lastDay, or are deleted when they start later.
   * Lessons recorded in the exam class keep a placement up to the last of them.
   */
  function endTempAfter(studentId, sourceClassId, lastDay, withdrawal) {
    var rels = table('StudentClasses');
    var drop = [];
    var touched = {};
    var changed = false;
    var ts = now();
    rels.slice().forEach(function (r) {
      if (LMS.toStr(r.status) !== '임시' || !same(r.student_id, studentId)) return;
      if (sourceClassId && !same(r.source_class_id, sourceClassId)) return;
      var start = LMS.toStr(r.start_date);
      var end = LMS.toStr(r.end_date);
      if (end && end <= lastDay) return;
      var from = start > lastDay ? start : LMS.addDays(lastDay, 1);
      var sources = withdrawal ? [] : regularClassIdsDuring(studentId, from, end);
      if (sources.indexOf(LMS.toStr(r.source_class_id)) !== -1) return;
      if (sources.length) {
        if (start < from) {
          rels.push(Object.assign({}, r, {
            id: ctx.nextIds('REL', 1)[0], start_date: from, source_class_id: sources[0], created_at: ts
          }));
          r.end_date = lastDay;
        } else {
          r.source_class_id = sources[0];
        }
      } else {
        var lastLesson = table('Lessons').filter(function (l) {
          return same(l.student_id, studentId) && same(l.class_id, r.class_id) && LMS.inRange(l.lesson_date, start, end);
        }).map(function (l) { return LMS.toStr(l.lesson_date); }).sort().pop() || '';
        if (start > lastDay && !lastLesson) drop.push(r);
        else r.end_date = lastLesson > lastDay ? lastLesson : lastDay;
      }
      r.updated_at = ts;
      changed = true;
      var pid = periodOfClass(r.class_id);
      if (pid) touched[pid] = true;
    });
    if (!changed) return;
    saveTable('StudentClasses', rels.filter(function (r) { return drop.indexOf(r) === -1; }));
    Object.keys(touched).forEach(notifyPlacementChanged);
  }

  /**
   * Plan of a new regular assignment. newStudent: the row of a student not saved yet; only
   * check.assign passes it, never a command (its input comes from the browser).
   */
  function assignPlan(data, newStudent) {
    data = data || {};
    var studentId = LMS.toStr(data.student_id);
    var classId = LMS.toStr(data.class_id);
    var student = newStudent || findStudent(studentId);
    if (!student) return refused(NO_STUDENT);
    var cls = findClass(classId);
    if (!cls) return refused(NO_CLASS);
    if (LMS.toStr(student.status) === '퇴원') return refused('퇴원한 학생은 반에 배정할 수 없습니다.');
    if (LMS.toStr(cls.status) !== '운영') return refused('종료된 반에는 배정할 수 없습니다.');
    if (LMS.toStr(cls.class_type) === '시험대비') return refused('시험대비 반은 임시 편성으로 넣어 주세요.');
    var start = LMS.toStr(data.start_date) || ctx.today();
    if (!LMS.isIsoDate(start)) return refused('반 시작일 형식이 올바르지 않습니다.');
    var exists = table('StudentClasses').some(function (r) {
      return same(r.student_id, studentId) && same(r.class_id, classId) && LMS.toStr(r.status) === '현재';
    });
    if (exists) return refused('이미 해당 반에 소속되어 있습니다.');
    var clash = sameClassOverlap(studentId, classId, start, '', '');
    if (clash) return refused('이 반의 이전 배정(' + clash.start_date + ' ~ ' + clash.end_date + ')과 기간이 겹칩니다. 시작일을 ' + LMS.addDays(clash.end_date, 1) + ' 이후로 잡아 주세요.');
    return { problem: '', student_id: studentId, class_id: classId, start: start };
  }

  /**
   * New regular assignment. skipSync: the caller syncs exam-prep placements itself, or the
   * student is new and has none.
   */
  function assign(data, skipSync) {
    var plan = checked(assignPlan(data));
    var rels = table('StudentClasses');
    var ts = now();
    var row = {
      id: ctx.nextIds('REL', 1)[0],
      student_id: plan.student_id,
      class_id: plan.class_id,
      start_date: plan.start,
      end_date: '',
      status: '현재',
      created_at: ts,
      updated_at: ts
    };
    rels.push(row);
    saveTable('StudentClasses', rels);
    if (!skipSync) syncExamPrep([{ student_id: row.student_id, start: row.start_date, end: '' }]);
    return row;
  }

  /** Why the regular assignment cannot start on `start`, or '' when it can. */
  function startProblem(rel, start) {
    if (!rel || LMS.toStr(rel.status) === '임시') return '시험대비 임시 배정은 반 상세에서 바꿔 주세요.';
    if (!LMS.isIsoDate(start)) return '시작일 형식이 올바르지 않습니다.';
    var end = LMS.toStr(rel.end_date);
    if (end && start > end) return '시작일은 이 배정의 마지막 수업일(' + end + ')보다 늦을 수 없습니다.';
    var first = table('Lessons').filter(function (l) {
      var d = LMS.toStr(l.lesson_date);
      return same(l.student_id, rel.student_id) && same(l.class_id, rel.class_id) &&
        d >= LMS.toStr(rel.start_date) && (!end || d <= end);
    }).map(function (l) { return LMS.toStr(l.lesson_date); }).sort()[0];
    if (first && start > first) return '이 반 수업 기록이 ' + first + '부터 있어 시작일을 그 뒤로 옮길 수 없습니다.';
    var clash = sameClassOverlap(rel.student_id, rel.class_id, start, end, rel.id);
    if (clash) return '이 반의 다른 배정(' + clash.start_date + ' ~ ' + (clash.end_date || '현재') + ')과 기간이 겹칩니다.';
    // A move ends the old class the day before the new one starts; pulling the start earlier would overlap it.
    var dayBefore = LMS.addDays(LMS.toStr(rel.start_date), -1);
    var prev = table('StudentClasses').filter(function (r) {
      return same(r.student_id, rel.student_id) && LMS.toStr(r.status) === '종료' &&
        !same(r.class_id, rel.class_id) && LMS.toStr(r.end_date) === dayBefore;
    })[0];
    if (prev && start <= dayBefore) {
      var pc = LMS.findById(table('Classes'), 'class_id', prev.class_id);
      return '반 이동으로 시작한 배정입니다. 이전 반(' + (pc ? pc.class_name : prev.class_id) + ')의 마지막 수업일(' + dayBefore + ') 다음 날보다 앞당길 수 없습니다.';
    }
    return '';
  }

  /** Recorded class days in the newly covered range on which the student has no lesson. */
  function startMissingDates(rel, start) {
    var from = LMS.toStr(start);
    var to = LMS.addDays(LMS.toStr(rel.start_date), -1);
    if (!from || from > to) return [];
    var cid = LMS.toStr(rel.class_id);
    var dates = {};
    table('ClassSessions').concat(table('Lessons')).forEach(function (r) {
      if (LMS.toStr(r.class_id) === cid && LMS.inRange(r.lesson_date, from, to)) dates[LMS.toStr(r.lesson_date)] = true;
    });
    table('Lessons').forEach(function (l) {
      if (LMS.toStr(l.class_id) === cid && same(l.student_id, rel.student_id)) delete dates[LMS.toStr(l.lesson_date)];
    });
    return Object.keys(dates).sort();
  }

  function applyStart(rel, start) {
    var from = start < LMS.toStr(rel.start_date) ? start : LMS.toStr(rel.start_date);
    rel.start_date = start;
    rel.updated_at = now();
    saveRels();
    // Resume dates of exam-prep periods are computed from regular assignment ranges.
    table('ExamPeriods').forEach(function (p) {
      if (LMS.rangesOverlap(p.start_date, p.end_date, from, rel.end_date)) notifyPlacementChanged(p.exam_period_id);
    });
    return rel;
  }

  function startPlan(data) {
    data = data || {};
    var rel = LMS.findById(table('StudentClasses'), 'id', data.id);
    if (!rel) return refused('반 배정 정보를 찾을 수 없습니다.');
    var start = LMS.toStr(data.start_date);
    return { problem: startProblem(rel, start), rel: rel, start: start };
  }

  /** Check a start-date change before saving: the blocking reason, and class days that would show this student unrecorded. */
  function previewStart(data) {
    var plan = startPlan(data);
    if (!plan.rel) throw new Error(plan.problem);
    var missing = plan.problem ? [] : startMissingDates(plan.rel, plan.start);
    return { id: plan.rel.id, start_date: plan.start, problem: plan.problem, missing_dates: missing, missing_count: missing.length };
  }

  /** Change when a regular assignment starts (e.g. a student entered with today's date for an earlier class). */
  function changeStart(data) {
    var plan = checked(startPlan(data));
    return applyStart(plan.rel, plan.start);
  }

  /**
   * The enrollment date moved from `prev` to `next`: the first regular assignment follows when it
   * started on `prev`. null when there is none to follow, else { synced, problem }.
   */
  function followEnrollment(studentId, prev, next) {
    var first = firstRegular(studentId);
    if (!first || LMS.toStr(first.start_date) !== prev) return null;
    var problem = startProblem(first, next);
    if (problem) return { synced: false, problem: problem };
    applyStart(first, next);
    return { synced: true, problem: '' };
  }

  /**
   * The one assignment a move or removal acts on: by relation id, by class, or the only regular
   * class. A student in two classes must say which one, so moving never ends both.
   */
  function pickRel(studentId, relId, classId) {
    var rels = openRegular(studentId);
    if (relId) {
      var byId = LMS.findById(table('StudentClasses'), 'id', relId);
      if (!byId || !same(byId.student_id, studentId)) return refused('반 배정 정보를 찾을 수 없습니다.');
      if (LMS.toStr(byId.status) === '임시') return refused('시험대비 임시 배정은 반 상세에서 바꿔 주세요.');
      if (LMS.toStr(byId.status) !== '현재') return refused('이미 끝난 반 배정입니다.');
      return { problem: '', rel: byId };
    }
    if (classId) {
      var byClass = rels.filter(function (r) { return same(r.class_id, classId); })[0];
      if (!byClass) return refused('현재 반 배정 정보를 찾을 수 없습니다.');
      return { problem: '', rel: byClass };
    }
    if (!rels.length) return refused('지금 다니는 반이 없습니다. 반 배정을 써 주세요.');
    if (rels.length > 1) return refused('두 반 이상 다니는 학생입니다. 어느 반에서 옮길지 골라 주세요.');
    return { problem: '', rel: rels[0] };
  }

  /** Why moving this assignment to the class on the date is not allowed, or '' when it is. */
  function moveProblem(rel, toClassId, start) {
    if (!LMS.isIsoDate(start)) return '이동일 형식이 올바르지 않습니다.';
    if (same(rel.class_id, toClassId)) return '지금 다니는 반과 같은 반입니다.';
    var cls = LMS.findById(table('Classes'), 'class_id', toClassId);
    if (!cls) return '옮겨 갈 반을 찾을 수 없습니다.';
    if (LMS.toStr(cls.status) !== '운영') return '종료된 반으로는 옮길 수 없습니다.';
    if (LMS.toStr(cls.class_type) === '시험대비') return '시험대비 반은 임시 편성으로 넣어 주세요.';
    var already = openRegular(rel.student_id).some(function (r) { return same(r.class_id, toClassId); });
    if (already) return '이미 ' + cls.class_name + '에 다니고 있습니다.';
    if (start <= LMS.toStr(rel.start_date)) {
      return '이동일은 지금 반 시작일(' + rel.start_date + ') 다음 날부터 고를 수 있습니다. 잘못 넣은 배정이면 배정 삭제 후 다시 배정해 주세요.';
    }
    var later = lessonOnOrAfter(rel.student_id, rel.class_id, start);
    if (later) return '이동일 이후(' + later + ') 지금 반에 수업 기록이 있습니다. 이동일을 그 뒤로 잡아 주세요.';
    return '';
  }

  /**
   * Exam-prep placements name the regular class the student is away from. From `start` on, the
   * days are away from `toClassId` instead (a placement spanning `start` is split).
   */
  function moveTempSource(studentId, fromClassId, toClassId, start) {
    var rels = table('StudentClasses');
    var touched = {};
    var ts = now();
    rels.slice().forEach(function (r) {
      if (LMS.toStr(r.status) !== '임시' || !same(r.student_id, studentId)) return;
      if (LMS.toStr(r.source_class_id) !== fromClassId || LMS.toStr(r.end_date) < start) return;
      if (LMS.toStr(r.start_date) >= start) {
        r.source_class_id = toClassId;
      } else {
        rels.push(Object.assign({}, r, {
          id: ctx.nextIds('REL', 1)[0], start_date: start, source_class_id: toClassId, created_at: ts
        }));
        r.end_date = LMS.addDays(start, -1);
      }
      r.updated_at = ts;
      var pid = periodOfClass(r.class_id);
      if (pid) touched[pid] = true;
    });
    if (!Object.keys(touched).length) return;
    saveTable('StudentClasses', rels);
    Object.keys(touched).forEach(notifyPlacementChanged);
  }

  function applyMove(rel, toClassId, start) {
    rel.end_date = LMS.addDays(start, -1);
    rel.status = '종료';
    rel.updated_at = now();
    saveRels();
    var created = assign({ student_id: rel.student_id, class_id: toClassId, start_date: start }, true);
    moveTempSource(rel.student_id, LMS.toStr(rel.class_id), LMS.toStr(toClassId), start);
    carryTextbooks(rel.student_id, LMS.toStr(rel.class_id), LMS.toStr(toClassId));
    syncExamPrep([{ student_id: rel.student_id, start: LMS.toStr(rel.start_date), end: '' }]);
    return created;
  }

  /** The student's own textbooks (개별 교재) still in use in the class they leave go with them. */
  function carryTextbooks(studentId, fromClassId, toClassId) {
    if (!LMS.carryStudentTextbooks) return;
    var students = table('Students');
    var student = LMS.findById(students, 'student_id', studentId);
    var books = student && LMS.carryStudentTextbooks(student, fromClassId, toClassId);
    if (!books) return;
    student.textbooks = books;
    student.updated_at = now();
    saveTable('Students', students);
  }

  function movePlan(data) {
    data = data || {};
    var studentId = LMS.toStr(data.student_id);
    var newClassId = LMS.toStr(data.class_id);
    if (!findStudent(studentId)) return refused(NO_STUDENT);
    if (!findClass(newClassId)) return refused(NO_CLASS);
    var start = LMS.toStr(data.start_date) || ctx.today();
    var picked = pickRel(studentId, LMS.toStr(data.from_rel_id || data.current_rel_id), LMS.toStr(data.from_class_id));
    if (picked.problem) return picked;
    return { problem: moveProblem(picked.rel, newClassId, start), rel: picked.rel, class_id: newClassId, start: start };
  }

  /** Move one student: from_rel_id / from_class_id picks the class they leave (required with two). */
  function move(data) {
    var plan = checked(movePlan(data));
    return applyMove(plan.rel, plan.class_id, plan.start);
  }

  /**
   * Run fn(studentId) for every student and collect the results. Errors are gathered per student
   * name; when any student failed, throws `failLabel` followed by '이름: 이유' lines. Callers run
   * inside the service transaction, so changes made for the other students roll back.
   */
  function forEachStudent(ids, failLabel, fn) {
    var results = [];
    var problems = [];
    ids.forEach(function (sid) {
      try {
        results.push(fn(sid));
      } catch (e) {
        problems.push(studentProblem(sid, (e && e.message) || String(e)));
      }
    });
    if (problems.length) throw new Error(failLabel + '\n' + problems.join('\n'));
    return results;
  }

  /** One '이름: 이유' line of a batch refusal. */
  function studentProblem(studentId, problem) {
    var st = findStudent(studentId);
    return (st ? st.name : studentId) + ': ' + problem;
  }

  function requireIds(values, emptyMessage) {
    var ids = LMS.uniqueIds(values);
    if (!ids.length) throw new Error(emptyMessage);
    return ids;
  }

  /**
   * Move several students of one class together. Every student is checked first; if any cannot
   * move, nothing changes and the reasons come back per student.
   */
  function moveManyPlan(data) {
    data = data || {};
    var fromId = LMS.toStr(data.from_class_id);
    var toId = LMS.toStr(data.to_class_id);
    if (!findClass(fromId) || !findClass(toId)) return refused(NO_CLASS);
    var start = LMS.toStr(data.date) || ctx.today();
    var ids = LMS.uniqueIds(data.student_ids);
    if (!ids.length) return refused('옮길 학생을 골라 주세요.');
    var rels = [];
    var problems = [];
    ids.forEach(function (sid) {
      var rel = openRegular(sid).filter(function (r) { return LMS.toStr(r.class_id) === fromId; })[0];
      var problem = rel ? moveProblem(rel, toId, start) : '이 반의 정규 배정이 아닙니다.';
      if (problem) problems.push(studentProblem(sid, problem));
      else rels.push(rel);
    });
    if (problems.length) return refused('옮기지 않았습니다.\n' + problems.join('\n'));
    return { problem: '', rels: rels, to: toId, start: start };
  }

  function moveMany(data) {
    var plan = checked(moveManyPlan(data));
    var moved = plan.rels.map(function (rel) { return applyMove(rel, plan.to, plan.start); });
    return { moved_count: moved.length };
  }

  /**
   * Put several students in a regular class. mode 'add' (default) adds the class to each; 'move'
   * moves a student who attends one regular class, assigns one who attends none, and fails one in
   * two or more (they must pick which class to leave).
   */
  function assignMany(data) {
    data = data || {};
    var classId = LMS.toStr(data.class_id);
    requireClass(classId);
    var mode = LMS.toStr(data.mode) || 'add';
    if (mode !== 'add' && mode !== 'move') throw new Error('배정 방식이 올바르지 않습니다.');
    var ids = requireIds(data.student_ids, '배정할 학생을 골라 주세요.');
    var start = LMS.toStr(data.start_date);
    var done = forEachStudent(ids, '배정하지 않았습니다.', function (sid) {
      var row = { student_id: sid, class_id: classId, start_date: start };
      if (mode === 'move' && openRegular(sid).length) return move(row);
      return assign(row);
    });
    return { count: done.length };
  }

  /** Take several students out of a class: each assignment ends on end_date (today when blank). */
  function closeMany(data) {
    data = data || {};
    var classId = LMS.toStr(data.class_id);
    requireClass(classId);
    var ids = requireIds(data.student_ids, '반에서 뺄 학생을 골라 주세요.');
    var done = forEachStudent(ids, '빼지 않았습니다.', function (sid) {
      return close({ student_id: sid, class_id: classId, end_date: data.end_date });
    });
    return { count: done.length };
  }

  /** Place several students in an exam-prep class for the same dates. */
  function addTempMany(data) {
    data = data || {};
    var classId = LMS.toStr(data.class_id);
    requireClass(classId);
    var items;
    if (Array.isArray(data.students) && data.students.length) {
      items = data.students.map(function (st) {
        return {
          student_id: LMS.toStr(st.student_id),
          start_date: LMS.toStr(st.start_date) || LMS.toStr(data.start_date),
          end_date: LMS.toStr(st.end_date) || LMS.toStr(data.end_date),
          source_class_id: LMS.toStr(st.source_class_id)
        };
      });
    } else {
      items = requireIds(data.student_ids, '추가할 학생을 골라 주세요.').map(function (sid) {
        return { student_id: sid, start_date: data.start_date, end_date: data.end_date };
      });
    }
    if (!items.length) throw new Error('추가할 학생을 골라 주세요.');
    var done = forEachStudent(items.map(function (st) { return st.student_id; }), '추가하지 않았습니다.', function (sid) {
      var st = items.filter(function (row) { return same(row.student_id, sid); })[0] || { student_id: sid };
      return addTemp({
        class_id: classId,
        student_id: sid,
        start_date: st.start_date,
        end_date: st.end_date,
        source_class_id: st.source_class_id
      });
    });
    return { count: done.length };
  }

  function closePlan(data) {
    data = data || {};
    var row = data.id ? LMS.findById(table('StudentClasses'), 'id', data.id) : null;
    if (!row && data.student_id && data.class_id) {
      row = openRegular(data.student_id).filter(function (r) { return same(r.class_id, data.class_id); })[0];
    }
    if (!row || LMS.toStr(row.status) !== '현재') return refused('현재 반 배정 정보를 찾을 수 없습니다.');
    var end = LMS.toStr(data.end_date) || ctx.today();
    if (!LMS.isIsoDate(end)) return refused('반 종료일 형식이 올바르지 않습니다.');
    if (end < LMS.toStr(row.start_date)) return refused('마지막 수업일이 반 시작일(' + row.start_date + ')보다 빠릅니다. 잘못 넣은 배정이면 배정 삭제를 써 주세요.');
    var later = lessonOnOrAfter(row.student_id, row.class_id, LMS.addDays(end, 1));
    if (later) return refused('마지막 수업일 뒤(' + later + ')에 이 반 수업 기록이 있습니다. 날짜를 그 뒤로 잡아 주세요.');
    return { problem: '', row: row, end: end };
  }

  /** Take a student out of a class: the assignment ends on end_date (today when blank). */
  function close(data) {
    var plan = checked(closePlan(data));
    var rels = table('StudentClasses');
    var row = plan.row;
    var end = plan.end;
    row.end_date = end;
    row.status = '종료';
    row.updated_at = now();
    saveTable('StudentClasses', rels);
    endTempAfter(row.student_id, LMS.toStr(row.class_id), end, false);
    syncExamPrep([{ student_id: row.student_id, start: LMS.toStr(row.start_date), end: '' }]);
    return row;
  }

  /** Whether a regular assignment left no trace (no lessons or homework checks) and can be deleted. */
  function removable(rel) {
    if (!rel || LMS.toStr(rel.status) === '임시') return false;
    var sid = LMS.toStr(rel.student_id);
    var cid = LMS.toStr(rel.class_id);
    var hasLesson = table('Lessons').some(function (l) {
      return LMS.toStr(l.student_id) === sid && LMS.toStr(l.class_id) === cid;
    });
    if (hasLesson) return false;
    var items = {};
    table('HomeworkItems').forEach(function (it) { if (LMS.toStr(it.class_id) === cid) items[LMS.toStr(it.item_id)] = true; });
    return !table('HomeworkChecks').some(function (c) { return LMS.toStr(c.student_id) === sid && items[LMS.toStr(c.item_id)]; });
  }

  function removePlan(data) {
    var row = LMS.findById(table('StudentClasses'), 'id', data && data.id);
    if (!row) return refused('반 배정 정보를 찾을 수 없습니다.');
    if (LMS.toStr(row.status) === '임시') return refused('시험대비 임시 배정은 반 상세에서 바꿔 주세요.');
    if (!removable(row)) return refused('이 반에 수업 기록이나 숙제 체크가 있어 삭제할 수 없습니다. ‘반에서 빼기’를 써 주세요.');
    return { problem: '', row: row };
  }

  /** Delete an assignment made by mistake. Only when the student has no records in that class. */
  function remove(data) {
    var row = checked(removePlan(data)).row;
    var rels = table('StudentClasses');
    saveTable('StudentClasses', rels.filter(function (r) { return r !== row; }));
    endTempAfter(row.student_id, LMS.toStr(row.class_id), LMS.addDays(LMS.toStr(row.start_date), -1), false);
    syncExamPrep([{ student_id: row.student_id, start: LMS.toStr(row.start_date), end: LMS.toStr(row.end_date) }]);
    return { deleted: true, id: row.id };
  }

  /**
   * The student withdrew: every open regular assignment ends (see endForClosing), and so does every
   * exam-prep placement running past the latest of those ends (yesterday when none was open).
   */
  function endForWithdrawal(studentId) {
    var lastDay = LMS.addDays(ctx.today(), -1);
    var ended = openRegular(studentId).map(function (r) {
      var change = { student_id: r.student_id, start: LMS.toStr(r.start_date), end: '' };
      endForClosing(r);
      if (r.end_date > lastDay) lastDay = r.end_date;
      return change;
    });
    saveRels();
    endTempAfter(studentId, '', lastDay, true);
    syncExamPrep(ended);
  }

  /** 열린 정규 배정 in the class: the assignments closing the class ends. */
  function openRegularInClass(classId) {
    var classes = table('Classes');
    return table('StudentClasses').filter(function (r) {
      return same(r.class_id, classId) && LMS.toStr(r.status) === '현재' && isRegular(r, classes);
    });
  }

  /** The regular class closed: its open assignments end (see endForClosing), with placements away from it. */
  function endForClassClose(classId) {
    var closed = openRegularInClass(classId);
    var ended = closed.map(function (r) {
      var change = { student_id: r.student_id, start: LMS.toStr(r.start_date), end: '' };
      endForClosing(r);
      return change;
    });
    saveRels();
    closed.forEach(function (r) { endTempAfter(r.student_id, LMS.toStr(classId), r.end_date, false); });
    syncExamPrep(ended);
  }

  /** Why the student cannot get another exam-prep placement in [start, end] ('' when they can). */
  function tempOverlapProblem(studentId, start, end, ignoreRelId) {
    var clash = table('StudentClasses').filter(function (r) {
      return LMS.toStr(r.status) === '임시' && same(r.student_id, studentId) &&
        !same(r.id, ignoreRelId) && LMS.rangesOverlap(r.start_date, r.end_date, start, end);
    })[0];
    if (!clash) return '';
    var s = findStudent(studentId);
    return (s ? s.name : studentId) + ' 학생은 그 기간에 이미 다른 시험대비 반에 배정되어 있습니다.';
  }

  /** Throws when the student already has an exam-prep placement overlapping [start, end]. */
  function assertNoTempOverlap(studentId, start, end, ignoreRelId) {
    var problem = tempOverlapProblem(studentId, start, end, ignoreRelId);
    if (problem) throw new Error(problem);
  }

  /** Placements in a new exam-prep class: [{ student_id, source_class_id, start_date, end_date }], already checked. */
  function placeTemp(classId, students) {
    var rels = table('StudentClasses');
    var ids = ctx.nextIds('REL', students.length);
    var ts = now();
    students.forEach(function (st, i) {
      rels.push({
        id: ids[i], student_id: st.student_id, class_id: classId,
        start_date: st.start_date, end_date: st.end_date, status: '임시',
        assignment_type: '임시', source_class_id: st.source_class_id, created_at: ts, updated_at: ts
      });
    });
    saveTable('StudentClasses', rels);
  }

  /** Allowed temp dates: class start/end ∩ period start/end. */
  function tempBounds(period, cls) {
    var start = LMS.toStr(cls && cls.start_date) || period.start_date;
    var end = LMS.toStr(cls && cls.end_date) || period.end_date;
    if (period.start_date && start < period.start_date) start = period.start_date;
    if (period.end_date && end > period.end_date) end = period.end_date;
    return { start: start, end: end };
  }

  /**
   * Default last day in the exam class: ExamPeriods.schoolExamLastDay ∩ class/period range.
   * Callers omit end_date so this stays the only write-side rule (browser may still display).
   */
  function defaultTempEnd(period, cls, student) {
    var bounds = tempBounds(period, cls);
    var key = LMS.schoolGroupKey(student.school, student.grade);
    var exam = (key && ctx.schoolExamLastDay) ? LMS.toStr(ctx.schoolExamLastDay(period, key)) : '';
    if (!exam) return bounds.end;
    if (bounds.start && exam < bounds.start) return bounds.end;
    if (bounds.end && exam > bounds.end) return bounds.end;
    return exam;
  }

  function addTempPlan(data) {
    data = data || {};
    var cls = findClass(data.class_id);
    if (!cls) return refused(NO_CLASS);
    if (LMS.toStr(cls.class_type) !== '시험대비') return refused('시험대비 반이 아닙니다.');
    var period = findPeriod(cls.exam_period_id);
    if (!period) return refused(NO_PERIOD);
    var sid = LMS.toStr(data.student_id);
    var stu = findStudent(sid);
    if (!stu) return refused(NO_STUDENT);
    if (LMS.toStr(stu.status) !== '재원') return refused(stu.name + ' 학생은 재원생이 아니라 편성할 수 없습니다.');
    var bounds = tempBounds(period, cls);
    var start = LMS.toStr(data.start_date) || bounds.start;
    var end = LMS.toStr(data.end_date) || defaultTempEnd(period, cls, stu);
    if (start < bounds.start || end > bounds.end || end < start) return refused('날짜는 시험대비 기간 안이어야 합니다.');
    var clash = tempOverlapProblem(sid, start, end);
    if (clash) return refused(clash);
    return { problem: '', cls: cls, period: period, student_id: sid, start: start, end: end };
  }

  function addTemp(data) {
    var plan = checked(addTempPlan(data));
    var sid = plan.student_id;
    var rels = table('StudentClasses');
    var ts = now();
    var row = {
      id: ctx.nextIds('REL', 1)[0], student_id: sid, class_id: plan.cls.class_id, start_date: plan.start, end_date: plan.end,
      status: '임시', assignment_type: '임시',
      source_class_id: LMS.toStr(data.source_class_id) || regularClassIdsDuring(sid, plan.start, plan.end)[0] || '',
      created_at: ts, updated_at: ts
    };
    rels.push(row);
    saveTable('StudentClasses', rels);
    notifyPlacementChanged(plan.period.exam_period_id);
    return row;
  }

  function tempPlan(relId) {
    var rels = table('StudentClasses');
    var rel = LMS.findById(rels, 'id', relId);
    if (!rel || LMS.toStr(rel.status) !== '임시') return refused('시험대비 배정을 찾을 수 없습니다.');
    var cls = findClass(rel.class_id);
    if (!cls) return refused(NO_CLASS);
    var period = findPeriod(cls.exam_period_id);
    if (!period) return refused(NO_PERIOD);
    return { problem: '', rels: rels, rel: rel, cls: cls, period: period };
  }

  function endTempPlan(relId, date) {
    var t = tempPlan(relId);
    if (t.problem) return t;
    var d = LMS.toStr(date);
    if (!LMS.isIsoDate(d)) return refused('마지막 수업일을 입력해 주세요.');
    if (d < LMS.toStr(t.rel.start_date)) return refused('마지막 수업일이 시작일보다 빠릅니다. 배정을 빼려면 ‘제외’를 쓰세요.');
    var bounds = tempBounds(t.period, t.cls);
    if (d > bounds.end) return refused('마지막 수업일은 시험대비 기간 안이어야 합니다.');
    t.date = d;
    return t;
  }

  /** Early return: the temporary assignment ends on `date` (last day in the exam class). */
  function endTemp(relId, date) {
    var t = checked(endTempPlan(relId, date));
    t.rel.end_date = t.date;
    t.rel.updated_at = now();
    saveTable('StudentClasses', t.rels);
    notifyPlacementChanged(t.period.exam_period_id);
    return t.rel;
  }

  function removeTemp(relId) {
    var t = checked(tempPlan(relId));
    var hasLessons = table('Lessons').some(function (l) {
      return same(l.class_id, t.rel.class_id) && same(l.student_id, t.rel.student_id);
    });
    if (hasLessons) throw new Error('이미 이 반 수업 기록이 있어 뺄 수 없습니다. ‘조기 복귀’로 마지막 수업일을 정하세요.');
    saveTable('StudentClasses', t.rels.filter(function (r) { return r !== t.rel; }));
    notifyPlacementChanged(t.period.exam_period_id);
    return true;
  }

  /** Keep the placements in the period's exam-prep classes (classIds) inside its (new) dates. */
  function clampTempToPeriod(period, classIds) {
    var rels = table('StudentClasses');
    var ids = (classIds || []).map(LMS.toStr);
    var changed = false;
    rels.forEach(function (r) {
      if (LMS.toStr(r.status) !== '임시' || ids.indexOf(LMS.toStr(r.class_id)) === -1) return;
      if (!r.start_date || r.start_date < period.start_date) { r.start_date = period.start_date; changed = true; }
      if (!r.end_date || r.end_date > period.end_date) { r.end_date = period.end_date; changed = true; }
      if (r.end_date < r.start_date) { r.end_date = r.start_date; changed = true; }
    });
    if (changed) saveTable('StudentClasses', rels);
  }

  /** Keep this class's temp placements inside class ∩ period (e.g. after shortening class end_date). */
  function clampTempToClass(cls, period) {
    if (!cls || !period) return;
    var bounds = tempBounds(period, cls);
    var cid = LMS.toStr(cls.class_id);
    var rels = table('StudentClasses');
    var changed = false;
    rels.forEach(function (r) {
      if (LMS.toStr(r.status) !== '임시' || LMS.toStr(r.class_id) !== cid) return;
      if (!r.start_date || r.start_date < bounds.start) { r.start_date = bounds.start; changed = true; }
      if (!r.end_date || r.end_date > bounds.end) { r.end_date = bounds.end; changed = true; }
      if (r.end_date < r.start_date) { r.end_date = r.start_date; changed = true; }
    });
    if (changed) {
      saveTable('StudentClasses', rels);
      notifyPlacementChanged(period.exam_period_id);
    }
  }

  /**
   * The period's exam-prep classes closed: students go back after `lastDay`. Placements still running
   * end there and ones that had not started never happen (종료 without an end date). The planned end
   * stays on the row so restoreTemp can put it back.
   */
  function endTempForClose(classIds, lastDay) {
    var ids = classIds.map(LMS.toStr);
    var ts = now();
    saveTable('StudentClasses', table('StudentClasses').map(function (r) {
      var end = LMS.toStr(r.end_date);
      if (LMS.toStr(r.status) !== '임시' || ids.indexOf(LMS.toStr(r.class_id)) === -1 || (end && end <= lastDay)) return r;
      var started = LMS.toStr(r.start_date) <= lastDay;
      return Object.assign({}, r, {
        status: started ? '임시' : '종료', end_date: started ? lastDay : '', reopen_end_date: end, updated_at: ts
      });
    }));
  }

  /**
   * Undo endTempForClose. A student who is no longer 재원 or is placed elsewhere in those days keeps
   * the shortened placement and the planned `reopen_end_date` (so a later close→reopen can try again);
   * returns the names of those students.
   */
  function restoreTemp(classIds) {
    var ids = classIds.map(LMS.toStr);
    var ts = now();
    var skipped = [];
    saveTable('StudentClasses', table('StudentClasses').map(function (r) {
      if (!LMS.toStr(r.reopen_end_date) || ids.indexOf(LMS.toStr(r.class_id)) === -1) return r;
      var student = findStudent(r.student_id);
      var blocked = !student || LMS.toStr(student.status) !== '재원' ||
        tempOverlapProblem(r.student_id, r.start_date, r.reopen_end_date, r.id);
      if (blocked) {
        skipped.push(student ? student.name : LMS.toStr(r.student_id));
        return r;
      }
      return Object.assign({}, r, { status: '임시', end_date: r.reopen_end_date, reopen_end_date: '', updated_at: ts });
    }));
    return skipped;
  }

  /**
   * An exam-prep class's dates moved from `before` to `after` ({ start, end }): placements on the old
   * first/last day follow it (unless the student is placed elsewhere then), the rest are cut to fit,
   * and ones left wholly outside never happen.
   */
  function refitTemp(classId, before, after) {
    var ts = now();
    saveTable('StudentClasses', table('StudentClasses').map(function (r) {
      if (LMS.toStr(r.status) !== '임시' || !same(r.class_id, classId)) return r;
      var oldStart = LMS.toStr(r.start_date) || before.start;
      var oldEnd = LMS.toStr(r.end_date) || before.end;
      var start = oldStart === before.start || oldStart < after.start ? after.start : oldStart;
      var end = oldEnd === before.end || oldEnd > after.end ? after.end : oldEnd;
      if (tempOverlapProblem(r.student_id, start, end, r.id)) {
        start = oldStart < after.start ? after.start : oldStart;
        end = oldEnd > after.end ? after.end : oldEnd;
      }
      if (end < start) return Object.assign({}, r, { status: '종료', end_date: '', updated_at: ts });
      if (start === r.start_date && end === r.end_date) return r;
      return Object.assign({}, r, { start_date: start, end_date: end, updated_at: ts });
    }));
  }

  /** Delete every assignment row in the classes (an exam period being deleted). */
  function dropForClasses(classIds) {
    saveTable('StudentClasses', table('StudentClasses').filter(function (r) {
      return classIds.indexOf(LMS.toStr(r.class_id)) === -1;
    }));
  }

  /**
   * Checks before a change: the message the command would throw, or '' when it would go through.
   * Each takes the command's arguments and saves nothing. check.assign also takes the row of a
   * student not saved yet (a new student created with a class).
   */
  var check = {
    assign: function (data, newStudent) { return assignPlan(data, newStudent).problem; },
    move: function (data) { return movePlan(data).problem; },
    moveMany: function (data) { return moveManyPlan(data).problem; },
    changeStart: function (data) { return startPlan(data).problem; },
    close: function (data) { return closePlan(data).problem; },
    remove: function (data) { return removePlan(data).problem; },
    addTemp: function (data) { return addTempPlan(data).problem; },
    endTemp: function (relId, date) { return endTempPlan(relId, date).problem; }
  };

  return {
    check: check,
    members: members,
    recordTargets: recordTargets,
    awayFrom: awayFrom,
    membersDuring: membersDuring,
    attending: attending,
    inClassOn: inClassOn,
    history: history,
    tempPlacements: tempPlacements,
    upcoming: upcoming,
    isUnassigned: isUnassigned,
    openRegular: openRegular,
    openRegularInClass: openRegularInClass,
    firstRegular: firstRegular,
    regularClassIdsDuring: regularClassIdsDuring,
    classPlacements: classPlacements,
    removable: removable,
    assign: function (data) { return assign(data); },
    // A new student's first class: no exam-prep placements to sync yet.
    assignFirst: function (data) { return assign(data, true); },
    previewStart: previewStart,
    changeStart: changeStart,
    followEnrollment: followEnrollment,
    move: move,
    moveMany: moveMany,
    assignMany: assignMany,
    close: close,
    closeMany: closeMany,
    remove: remove,
    endForWithdrawal: endForWithdrawal,
    endForClassClose: endForClassClose,
    assertNoTempOverlap: assertNoTempOverlap,
    placeTemp: placeTemp,
    addTemp: addTemp,
    addTempMany: addTempMany,
    endTemp: endTemp,
    removeTemp: removeTemp,
    clampTempToPeriod: clampTempToPeriod,
    clampTempToClass: clampTempToClass,
    endTempForClose: endTempForClose,
    restoreTemp: restoreTemp,
    refitTemp: refitTemp,
    dropForClasses: dropForClasses,
    syncExamPrep: syncExamPrep,
    forEachStudent: forEachStudent
  };
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = LMS;
}
