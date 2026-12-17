/**
 * 시험대비 기간 (ExamPeriods rows): which classes are the period's exam-prep classes, which regular
 * classes it suspends, and when each suspended class resumes. Every write to ExamPeriods rows goes
 * through here. Class rows go through Classes.createClass; placements through Assignments.addTemp.
 * createClasses/applyGroups remain as compat/agent shims over those seams (not the UI write path).
 * Resume dates: Assignments notifies via onPlacementChanged; createService binds that port to
 * recomputeResume after both modules exist (Service is composition root, not a glue leak of the
 * two roster concepts — ADR-0001). Terms follow GLOSSARY.md (시험대비 반, 휴강 반, 마지막 휴강일, 복귀일).
 * Server-only: reads tables, so it is not imported by the browser.
 */
var LMS = (typeof LMS !== 'undefined') ? LMS : {};
if (typeof module !== 'undefined' && module.exports && typeof require === 'function') {
  LMS = require('./00_Core.js');
  require('./04_SchoolExams.js');
}

/**
 * ctx: { table(name) → rows, saveTable(name, rows), today() → 'YYYY-MM-DD', now() → timestamp,
 * nextIds(prefix, count), assignments (02_Assignments.js), requireStudent(id) → row or throws,
 * createClass(data)? → Classes.createClass (compat createClasses/applyGroups; late-bound) }.
 * Queries read the tables again on every call. Commands throw a Korean message; callers run them
 * inside the service transaction. check.<command> answers whether a command would go through,
 * with the message it would throw ('' when it would).
 */
LMS.createExamPeriods = function (ctx) {
  var table = ctx.table;
  var saveTable = ctx.saveTable;
  var assignments = ctx.assignments;

  function createClassRow(data) {
    if (!ctx.createClass) throw new Error('시험대비 반을 만들 수 없습니다.');
    return ctx.createClass(data);
  }

  var NO_PERIOD = '시험대비 기간을 찾을 수 없습니다.';
  var HAS_LESSONS = '수업 기록이 있는 시험대비 기간은 삭제할 수 없습니다. ‘기간 마감’을 쓰세요.';

  function same(a, b) {
    return LMS.toStr(a) === LMS.toStr(b);
  }

  function isExamClass(cls) {
    return LMS.toStr(cls.class_type) === '시험대비';
  }

  function find(periodId) {
    return LMS.findById(table('ExamPeriods'), 'exam_period_id', periodId);
  }

  function requirePeriod(periodId) {
    var row = find(periodId);
    if (!row) throw new Error(NO_PERIOD);
    return row;
  }

  /** 시험대비 반: the exam-prep classes made for the period (closed ones included). */
  function classes(periodId) {
    return table('Classes').filter(function (c) {
      return same(c.exam_period_id, periodId) && isExamClass(c);
    });
  }

  function classIds(periodId) {
    return classes(periodId).map(function (c) { return LMS.toStr(c.class_id); });
  }

  /** '예정' · '진행 중' · '끝남' (dates passed, not closed) · '마감' · '취소'. */
  function state(period, today) {
    var st = LMS.toStr(period.status);
    if (st === '종료') return '마감';
    if (st === '취소') return '취소';
    var d = LMS.toStr(today) || ctx.today();
    if (d < period.start_date) return '예정';
    if (d > period.end_date) return '끝남';
    return '진행 중';
  }

  // ----- 휴강 반 and 복귀일 -----

  /** 마지막 휴강일 of a suspended class in the period ('' when closing lifted the whole suspension). */
  function lastSuspendedDay(period, classId) {
    var last = LMS.classSuspendedRanges(period, classId).pop();
    if (last) return last.to;
    return LMS.toStr(period.closed_on) ? '' : LMS.toStr(period.end_date);
  }

  function dayAfter(date) {
    return date ? LMS.addDays(date, 1) : '';
  }

  /** 복귀일: the first day the suspended class meets again (the day after its last suspended day). */
  function resumeDate(period, classId) {
    return dayAfter(lastSuspendedDay(period, classId));
  }

  /** The class's suspended range covering the date, or null. */
  function rangeOn(period, classId, date) {
    return LMS.classSuspendedRanges(period, classId).filter(function (w) { return LMS.inRange(date, w.from, w.to); })[0] || null;
  }

  /**
   * Placements of the period that take a student away from the suspended class: placed from it, or
   * attending it as a regular class at some point in the period.
   */
  function awayFromClass(period, classId, placements) {
    return placements.filter(function (r) {
      var sources = assignments.regularClassIdsDuring(r.student_id, period.start_date, period.end_date);
      return sources.indexOf(LMS.toStr(classId)) !== -1 || same(r.source_class_id, classId);
    });
  }

  function placementBackOn(period, rel) {
    return LMS.addDays(LMS.toStr(rel.end_date) || period.end_date, 1);
  }

  /**
   * Batch start, individual return: who comes back to the suspended class on which day,
   * [{ date, student_ids }] by date (one entry per placement, so a split placement counts twice).
   */
  function returns(period, classId) {
    var byDay = {};
    var placements = assignments.tempPlacements(classIds(period.exam_period_id));
    awayFromClass(period, classId, placements).forEach(function (r) {
      var back = placementBackOn(period, r);
      (byDay[back] = byDay[back] || []).push(LMS.toStr(r.student_id));
    });
    return Object.keys(byDay).sort().map(function (d) { return { date: d, student_ids: byDay[d] }; });
  }

  /**
   * Store each suspended class's last suspended day: it stays off until its first moved student
   * is back, then meets with whoever has returned. No moved students → period end.
   */
  function recomputeResume(periodId) {
    var periods = table('ExamPeriods');
    var period = LMS.findById(periods, 'exam_period_id', periodId);
    if (!period) return;
    var placements = assignments.tempPlacements(classIds(period.exam_period_id));
    var map = {};
    LMS.suspendedClassIds(period).forEach(function (classId) {
      var last = '';
      awayFromClass(period, classId, placements).forEach(function (r) {
        var end = LMS.toStr(r.end_date) || period.end_date;
        if (!last || end < last) last = end;
      });
      map[classId] = last && last < period.end_date ? last : period.end_date;
    });
    period.class_resume_dates = map;
    period.updated_at = ctx.now();
    saveTable('ExamPeriods', periods);
  }

  /**
   * How a class stands against exam periods on the date: { kind: 'exam_class', period } for an
   * exam-prep class, { kind: 'suspended', period, from, resume_date } while suspended, { kind: 'upcoming',
   * period, from, resume_date } for the next range it will be suspended, else null.
   */
  function classContext(cls, date) {
    var periods = table('ExamPeriods');
    if (isExamClass(cls)) {
      return { kind: 'exam_class', period: LMS.findById(periods, 'exam_period_id', cls.exam_period_id) };
    }
    // Special courses run in parallel with regular classes; never treat as exam-suspended.
    if (LMS.toStr(cls.class_type) === '특강') return null;
    var id = LMS.toStr(cls.class_id);
    var active = LMS.classSuspensionOn(cls, date, periods);
    if (active) {
      var now = rangeOn(active, id, date);
      return { kind: 'suspended', period: active, from: now.from, resume_date: dayAfter(now.to) };
    }
    var next = null;
    periods.forEach(function (p) {
      LMS.classSuspendedRanges(p, id).forEach(function (w) {
        if (w.from > date && (!next || w.from < next.from)) next = { kind: 'upcoming', period: p, from: w.from, resume_date: dayAfter(w.to) };
      });
    });
    return next;
  }

  /** Operating regular classes that would meet on the date but are suspended: [{ class_id, class_name, period_title, resume_date }]. */
  function suspendedOn(date) {
    var periods = table('ExamPeriods');
    var out = [];
    table('Classes').forEach(function (c) {
      if (LMS.toStr(c.status) !== '운영' || isExamClass(c) || LMS.toStr(c.class_type) === '특강' || !LMS.classTimeOn(c, date)) return;
      var p = LMS.classSuspensionOn(c, date, periods);
      if (!p) return;
      out.push({ class_id: c.class_id, class_name: c.class_name, period_title: p.title, resume_date: dayAfter(rangeOn(p, c.class_id, date).to) });
    });
    return out;
  }

  /**
   * Last day of the school exam matching the period (year, semester, type when set) for one school
   * and grade, overlapping the period; the earliest such exam. '' when none. Students go back after it.
   */
  function schoolExamLastDay(period, schoolKey) {
    var hit = table('SchoolExams').filter(function (x) {
      if (LMS.toStr(x.school_key) !== schoolKey || !x.exam_date) return false;
      if (period.exam_year && LMS.toStr(x.school_year) !== LMS.toStr(period.exam_year)) return false;
      if (period.exam_semester && LMS.toStr(x.semester) !== LMS.toStr(period.exam_semester)) return false;
      if (period.exam_type && LMS.toStr(x.exam_type) !== LMS.toStr(period.exam_type)) return false;
      var end = LMS.schoolExams.lastDay(x);
      return (!period.end_date || x.exam_date <= period.end_date) && (!period.start_date || end >= period.start_date);
    }).sort(function (a, b) { return LMS.toStr(a.exam_date).localeCompare(LMS.toStr(b.exam_date)); })[0];
    return hit ? LMS.schoolExams.lastDay(hit) : '';
  }

  // ----- Commands -----

  /** Open periods: not closed (종료) or cancelled. */
  function isOpenPeriod(period) {
    var st = LMS.toStr(period && period.status);
    return st !== '종료' && st !== '취소';
  }

  /** Default title from the start month, e.g. "3월 시험대비". */
  function titleForRange(startDate) {
    var m = Number(String(startDate || '').slice(5, 7));
    return (m ? m + '월 ' : '') + '시험대비';
  }

  /** Korean calendar heuristic from the end month: 4·5·9·10 → 중간, 6·7·11·12 → 기말. */
  function guessExamType(startDate, endDate) {
    var m = Number(String(endDate || startDate || '').slice(5, 7));
    if ([4, 5, 9, 10].indexOf(m) !== -1) return '중간';
    if ([6, 7, 11, 12].indexOf(m) !== -1) return '기말';
    return '';
  }

  /** Mar–Aug → 1학기, Sep–Feb → 2학기. */
  function guessExamSemester(startDate, endDate) {
    var m = Number(String(endDate || startDate || '').slice(5, 7));
    if (!m) return '';
    return (m >= 3 && m <= 8) ? '1' : '2';
  }

  /** Nearest overlapping SchoolExam's year/semester/type (기타 type ignored). */
  function metaFromOverlappingExams(start, end) {
    if (!LMS.schoolExams || !LMS.schoolExams.lastDay) return null;
    var rows = table('SchoolExams').filter(function (x) {
      if (!x.exam_date) return false;
      var last = LMS.schoolExams.lastDay(x);
      return x.exam_date <= end && last >= start;
    }).sort(function (a, b) {
      var da = Math.abs(LMS.daysBetween(LMS.schoolExams.lastDay(a), end));
      var db = Math.abs(LMS.daysBetween(LMS.schoolExams.lastDay(b), end));
      return da - db || LMS.toStr(a.exam_date).localeCompare(LMS.toStr(b.exam_date));
    });
    var best = rows[0];
    if (!best) return null;
    var type = LMS.toStr(best.exam_type);
    return {
      exam_year: LMS.toStr(best.school_year),
      exam_semester: LMS.toStr(best.semester),
      exam_type: type === '기타' ? '' : type
    };
  }

  /** Class hint + overlapping exams + calendar → year/semester/type for schoolExamLastDay. */
  function resolveExamMeta(start, end, hint) {
    hint = hint || {};
    var fromExams = metaFromOverlappingExams(start, end) || {};
    var year = LMS.toStr(hint.exam_year) || LMS.toStr(hint.school_year) ||
      fromExams.exam_year || start.slice(0, 4);
    var semester = LMS.toStr(hint.exam_semester) || LMS.toStr(hint.semester) ||
      fromExams.exam_semester || guessExamSemester(start, end);
    var type = LMS.toStr(hint.exam_type) || fromExams.exam_type || guessExamType(start, end);
    if (type && LMS.SCHOOL_EXAM_TYPES.indexOf(type) === -1) type = '';
    if (semester && ['1', '2'].indexOf(semester) === -1) semester = '';
    return { exam_year: year, exam_semester: semester, exam_type: type };
  }

  /** Blank period fields are wildcards; filled ones must equal the resolved meta. */
  function metaCompatible(period, meta) {
    if (meta.exam_year && period.exam_year && LMS.toStr(period.exam_year) !== meta.exam_year) return false;
    if (meta.exam_semester && period.exam_semester && LMS.toStr(period.exam_semester) !== meta.exam_semester) return false;
    if (meta.exam_type && period.exam_type && LMS.toStr(period.exam_type) !== meta.exam_type) return false;
    return true;
  }

  function metaScore(period, meta) {
    var score = 0;
    if (meta.exam_type && LMS.toStr(period.exam_type) === meta.exam_type) score += 8;
    if (meta.exam_year && LMS.toStr(period.exam_year) === meta.exam_year) score += 4;
    if (meta.exam_semester && LMS.toStr(period.exam_semester) === meta.exam_semester) score += 2;
    return score;
  }

  /**
   * Find an open ExamPeriod whose dates overlap [start, end], or create one.
   * hint: { school_year?, semester?, exam_year?, exam_semester?, exam_type? } from the class.
   * Prefers a period with compatible exam metadata; fills blank meta on reuse; sets meta on create
   * so schoolExamLastDay can distinguish midterm vs final when both overlap the window.
   * Expands the reused period when the new range sticks out past its ends.
   */
  function findOrCreateForDates(startDate, endDate, hint) {
    var start = LMS.toStr(startDate);
    var end = LMS.toStr(endDate);
    if (!LMS.isIsoDate(start) || !LMS.isIsoDate(end) || end < start) {
      throw new Error('시험대비 시작일과 종료일을 입력해 주세요.');
    }
    var meta = resolveExamMeta(start, end, hint);
    var open = table('ExamPeriods').filter(isOpenPeriod).filter(function (p) {
      return LMS.rangesOverlap(p.start_date, p.end_date, start, end) && metaCompatible(p, meta);
    }).sort(function (a, b) {
      return metaScore(b, meta) - metaScore(a, meta) ||
        LMS.toStr(a.start_date).localeCompare(LMS.toStr(b.start_date)) ||
        LMS.toStr(a.exam_period_id).localeCompare(LMS.toStr(b.exam_period_id));
    });
    var hit = open[0];
    if (hit) {
      var nextStart = start < hit.start_date ? start : hit.start_date;
      var nextEnd = end > hit.end_date ? end : hit.end_date;
      var nextYear = LMS.toStr(hit.exam_year) || meta.exam_year;
      var nextSem = LMS.toStr(hit.exam_semester) || meta.exam_semester;
      var nextType = LMS.toStr(hit.exam_type) || meta.exam_type;
      if (nextStart !== hit.start_date || nextEnd !== hit.end_date ||
          nextYear !== LMS.toStr(hit.exam_year) || nextSem !== LMS.toStr(hit.exam_semester) ||
          nextType !== LMS.toStr(hit.exam_type)) {
        save({
          exam_period_id: hit.exam_period_id,
          title: hit.title,
          start_date: nextStart,
          end_date: nextEnd,
          exam_year: nextYear,
          exam_semester: nextSem,
          exam_type: nextType,
          memo: hit.memo
        });
      }
      if (LMS.toStr(find(hit.exam_period_id).status) === '준비') markInProgress(hit.exam_period_id);
      return find(hit.exam_period_id);
    }
    var created = save({
      title: titleForRange(start),
      start_date: start,
      end_date: end,
      exam_year: meta.exam_year,
      exam_semester: meta.exam_semester,
      exam_type: meta.exam_type
    });
    markInProgress(created.exam_period_id);
    return find(created.exam_period_id);
  }

  function save(data) {
    var input = LMS.validateExamPeriodInput(data);
    var rows = table('ExamPeriods');
    var ts = ctx.now();
    var row;
    if (input.exam_period_id) {
      row = requirePeriod(input.exam_period_id);
      Object.keys(input).forEach(function (k) { if (k !== 'exam_period_id') row[k] = input[k]; });
      row.updated_at = ts;
      saveTable('ExamPeriods', rows);
      assignments.clampTempToPeriod(row, classIds(row.exam_period_id));
      recomputeResume(row.exam_period_id);
    } else {
      row = Object.assign({}, input, {
        exam_period_id: ctx.nextIds('EXP', 1)[0],
        suspended_class_ids: [],
        class_resume_dates: {},
        status: '준비',
        created_at: ts,
        updated_at: ts
      });
      rows.push(row);
      saveTable('ExamPeriods', rows);
    }
    return find(row.exam_period_id);
  }

  /** Checked placements of each group (with students), in input order. Omitted end_date → addTemp default. */
  function preparePlacements(period, groups) {
    var seen = {};
    return groups.map(function (g) {
      var name = LMS.toStr(g.class_name);
      if (!name) throw new Error('시험대비 반 이름을 입력해 주세요.');
      var gStart = LMS.toStr(g.start_date) || period.start_date;
      var students = g.students.map(function (st) {
        var sid = LMS.toStr(st.student_id);
        var stu = ctx.requireStudent(sid);
        if (LMS.toStr(stu.status) !== '재원') throw new Error(stu.name + ' 학생은 재원생이 아니라 편성할 수 없습니다.');
        if (seen[sid]) throw new Error('같은 학생이 두 반에 들어 있습니다.');
        seen[sid] = true;
        var start = LMS.toStr(st.start_date) || gStart;
        var end = LMS.toStr(st.end_date);
        if (!LMS.isIsoDate(start)) throw new Error(name + ': 날짜를 확인해 주세요.');
        if (start < period.start_date || start > period.end_date) throw new Error(name + ': 날짜는 시험대비 기간 안이어야 합니다.');
        if (end) {
          if (!LMS.isIsoDate(end) || end < start) throw new Error(name + ': 날짜를 확인해 주세요.');
          if (end > period.end_date) throw new Error(name + ': 날짜는 시험대비 기간 안이어야 합니다.');
          assignments.assertNoTempOverlap(sid, start, end);
        }
        return {
          student_id: sid,
          source_class_id: LMS.toStr(st.source_class_id),
          start_date: start,
          end_date: end
        };
      });
      return { name: name, group: g, students: students };
    });
  }

  /** Fields for Classes.createClass (pinned to this period). */
  function examClassPayload(period, pg) {
    var schedule = LMS.normalizeSchedule(pg.group.schedule);
    if (!schedule.length) throw new Error(pg.name + ': 수업 요일과 시간을 입력해 주세요.');
    schedule.forEach(function (sl) {
      if (!sl.start || !sl.end) throw new Error(pg.name + ': ' + sl.day + '요일 시간을 입력해 주세요.');
    });
    var grade = LMS.toStr(pg.group.target_grade);
    return {
      class_name: pg.name,
      grade: grade,
      teacher: LMS.toStr(pg.group.teacher),
      school_year: LMS.toStr(period.exam_year) || period.start_date.slice(0, 4),
      semester: LMS.toStr(period.exam_semester),
      schedule: schedule,
      class_type: '시험대비',
      start_date: LMS.toStr(pg.group.start_date) || period.start_date,
      end_date: LMS.toStr(pg.group.end_date) || period.end_date,
      exam_period_id: period.exam_period_id,
      target_school: LMS.toStr(pg.group.target_school),
      target_grade: grade,
      status: '운영'
    };
  }

  /** Flip 준비 → 진행 on first exam-prep write for the period. */
  function markInProgress(periodId) {
    var periods = table('ExamPeriods');
    var row = LMS.findById(periods, 'exam_period_id', periodId);
    if (!row) return;
    if (LMS.toStr(row.status) === '준비') {
      row.status = '진행';
      row.updated_at = ctx.now();
      saveTable('ExamPeriods', periods);
    }
  }

  /**
   * Compat/agent: empty exam-prep classes via Classes.createClass (pinned period).
   * Prefer UI/agent: Classes.createClass without a period id (findOrCreateForDates).
   * groups: [{ class_name, schedule, teacher?, target_school?, target_grade? }]
   */
  function createClasses(periodId, groups) {
    var period = requirePeriod(periodId);
    groups = groups || [];
    if (!groups.length) throw new Error('만들 시험대비 반이 없습니다.');
    var existing = classes(period.exam_period_id);
    var taken = {};
    existing.forEach(function (c) { taken[LMS.examClassNameKey(c.class_name)] = true; });
    var payloads = groups.map(function (g) {
      var name = LMS.toStr(g.class_name);
      if (!name) throw new Error('시험대비 반 이름을 입력해 주세요.');
      var key = LMS.examClassNameKey(name);
      if (taken[key]) throw new Error('‘' + key + '’ 이름의 시험대비 반이 이미 있습니다. 반 이름을 다르게 해 주세요.');
      taken[key] = true;
      return examClassPayload(period, { name: name, group: g, students: [] });
    });
    var created = payloads.map(function (payload) { return createClassRow(payload); });
    markInProgress(periodId);
    return { classes: created, period: find(periodId) };
  }

  /**
   * Compat/agent: create/place via Classes.createClass + Assignments.addTemp (same seams as UI).
   * A group with class_id adds students to that class; otherwise creates a new class.
   * Omitted student end_date uses Assignments default (school exam last day ∩ class range).
   * plan: { groups: [...], suspended_class_ids?: [] }
   */
  function applyGroups(periodId, plan) {
    var period = requirePeriod(periodId);
    plan = plan || {};
    var groups = (plan.groups || []).filter(function (g) { return (g.students || []).length; });
    if (!groups.length && !Array.isArray(plan.suspended_class_ids)) throw new Error('편성할 학생이 없습니다.');
    var existing = classes(period.exam_period_id);
    var taken = {};
    existing.forEach(function (c) { taken[LMS.examClassNameKey(c.class_name)] = true; });
    var targets = preparePlacements(period, groups).map(function (pg) {
      var classId = LMS.toStr(pg.group.class_id);
      if (classId) {
        var cls = LMS.findById(existing, 'class_id', classId);
        if (!cls) throw new Error(pg.name + ': 이 시험대비 기간의 반이 아닙니다.');
        return { cls: cls, students: pg.students };
      }
      var key = LMS.examClassNameKey(pg.name);
      if (taken[key]) throw new Error('‘' + key + '’ 이름의 시험대비 반이 이미 있습니다. 반 이름을 다르게 해 주세요.');
      taken[key] = true;
      return { payload: examClassPayload(period, pg), students: pg.students };
    });
    var created = targets.map(function (t) {
      var cls = t.cls || createClassRow(t.payload);
      t.students.forEach(function (st) {
        var data = {
          class_id: cls.class_id,
          student_id: st.student_id,
          start_date: st.start_date,
          source_class_id: st.source_class_id
        };
        if (st.end_date) data.end_date = st.end_date;
        assignments.addTemp(data);
      });
      return cls;
    });
    var periods = table('ExamPeriods');
    var row = LMS.findById(periods, 'exam_period_id', periodId);
    if (Array.isArray(plan.suspended_class_ids)) {
      row.suspended_class_ids = LMS.uniqueIds(plan.suspended_class_ids.map(LMS.toStr));
    }
    if (LMS.toStr(row.status) === '준비') row.status = '진행';
    saveTable('ExamPeriods', periods);
    recomputeResume(periodId);
    return { classes: created, period: find(periodId) };
  }

  /** A copy of the ExamPeriods row with the fields changed, saved in its place. */
  function patch(periodId, fields) {
    requirePeriod(periodId);
    saveTable('ExamPeriods', table('ExamPeriods').map(function (p) {
      return same(p.exam_period_id, periodId) ? Object.assign({}, p, fields, { updated_at: ctx.now() }) : p;
    }));
    return find(periodId);
  }

  /** The map without the keys that are not in ids. */
  function keepKeys(map, ids) {
    return Object.keys(map).reduce(function (out, key) {
      if (ids.indexOf(key) !== -1) out[key] = map[key];
      return out;
    }, {});
  }

  /** Hand-set windows clipped to [start, end]; a class with none left drops back to following return dates. */
  function clampClassWindowsMap(windows, start, end) {
    var all = LMS.jsonMap(windows);
    var next = {};
    Object.keys(all).forEach(function (id) {
      var list = all[id];
      if (!Array.isArray(list)) return;
      var clamped = list.map(function (w) {
        var from = LMS.toStr(w.from);
        var to = LMS.toStr(w.to);
        return { from: from < start ? start : from, to: to > end ? end : to };
      }).filter(function (w) { return w.from <= w.to; })
        .sort(function (a, b) { return a.from.localeCompare(b.from); });
      if (clamped.length) next[id] = clamped;
    });
    return next;
  }

  /** Replace the period's suspended regular classes (an empty list lifts them all). Hand-set windows of dropped classes go too. */
  function setSuspended(periodId, classIdList) {
    var ids = LMS.uniqueIds((classIdList || []).map(LMS.toStr));
    var period = requirePeriod(periodId);
    patch(periodId, { suspended_class_ids: ids, class_windows: keepKeys(LMS.jsonMap(period.class_windows), ids) });
    recomputeResume(periodId);
    return find(periodId);
  }

  /**
   * Set the days a regular class is off in the period: [{ from, to }]. null goes back to following
   * the students' return dates. A class not suspended yet becomes suspended.
   */
  function setClassWindows(periodId, classId, windows) {
    var id = LMS.toStr(classId);
    var period = requirePeriod(periodId);
    var cls = LMS.findById(table('Classes'), 'class_id', id);
    if (!cls) throw new Error('반 정보를 찾을 수 없습니다.');
    if ((LMS.toStr(cls.class_type) || '정규') !== '정규') throw new Error('정규 반만 휴강 구간을 정할 수 있습니다.');
    var all = Object.assign({}, LMS.jsonMap(period.class_windows));
    if (windows === null) delete all[id];
    else all[id] = LMS.validateSuspensionWindows(period, windows);
    patch(periodId, {
      suspended_class_ids: LMS.uniqueIds(LMS.suspendedClassIds(period).concat([id])),
      class_windows: all
    });
    recomputeResume(periodId);
    return find(periodId);
  }

  function lessonDates(ids) {
    return table('Lessons').filter(function (l) { return ids.indexOf(LMS.toStr(l.class_id)) !== -1; })
      .map(function (l) { return LMS.toStr(l.lesson_date); }).sort();
  }

  /**
   * Change the period's name and dates. Exam-prep classes that ran to the old first/last day follow
   * the new one, the others are cut to fit, and their placements with them. Days already recorded in
   * an exam-prep class must stay inside.
   */
  function updateDates(periodId, data) {
    data = data || {};
    var period = requirePeriod(periodId);
    if (LMS.toStr(period.status) === '종료') throw new Error('마감한 시험대비 기간입니다. 마감을 취소한 뒤 날짜를 바꿔 주세요.');
    var input = LMS.validateExamPeriodInput(Object.assign({}, period, {
      title: data.title === undefined ? period.title : data.title, start_date: data.start_date, end_date: data.end_date
    }));
    var outside = lessonDates(classIds(periodId)).filter(function (d) { return d < input.start_date || d > input.end_date; })[0];
    if (outside) throw new Error('시험대비 반 수업 기록이 있는 날(' + outside + ')은 기간에서 뺄 수 없습니다.');
    var moves = classes(periodId).map(function (c) {
      var before = { start: LMS.toStr(c.start_date) || period.start_date, end: LMS.toStr(c.end_date) || period.end_date };
      var after = {
        start: before.start === period.start_date || before.start < input.start_date ? input.start_date : before.start,
        end: before.end === period.end_date || before.end > input.end_date ? input.end_date : before.end
      };
      if (after.end < after.start) throw new Error(c.class_name + '의 기간(' + before.start + '~' + before.end + ')이 새 시험대비 기간 밖입니다.');
      return { class_id: LMS.toStr(c.class_id), before: before, after: after };
    });
    var ts = ctx.now();
    saveTable('Classes', table('Classes').map(function (c) {
      var move = LMS.findById(moves, 'class_id', c.class_id);
      return move ? Object.assign({}, c, { start_date: move.after.start, end_date: move.after.end, updated_at: ts }) : c;
    }));
    moves.forEach(function (m) { assignments.refitTemp(m.class_id, m.before, m.after); });
    // Clamp windows before save so its recomputeResume sees bounds that fit the new dates.
    patch(periodId, { class_windows: clampClassWindowsMap(period.class_windows, input.start_date, input.end_date) });
    return save(input);
  }

  /**
   * 마감: close the period and its exam-prep classes, and send everyone back. Regular classes meet
   * again from closed_on (today, or the day after the last lesson recorded in an exam-prep class).
   */
  function close(periodId) {
    var period = requirePeriod(periodId);
    if (LMS.toStr(period.status) === '종료') return period;
    var ids = classIds(periodId);
    var today = ctx.today();
    var lastLesson = lessonDates(ids).pop() || '';
    var closedOn = lastLesson >= today ? LMS.addDays(lastLesson, 1) : today;
    var open = classes(periodId).filter(function (c) { return LMS.toStr(c.status) === '운영'; })
      .map(function (c) { return LMS.toStr(c.class_id); });
    assignments.endTempForClose(ids, LMS.addDays(closedOn, -1));
    setClassStatus(ids, '종료');
    patch(periodId, { status: '종료', closed_on: closedOn, closed_class_ids: open });
    recomputeResume(periodId);
    return find(periodId);
  }

  /**
   * 마감 취소: the classes and placements that close ended run again. A period closed before closed_on
   * existed reopens all its exam-prep classes. Returns { period, skipped } with the names of students
   * whose placement could not be put back.
   */
  function reopen(periodId) {
    var period = requirePeriod(periodId);
    if (LMS.toStr(period.status) !== '종료') throw new Error('마감한 시험대비 기간이 아닙니다.');
    var ids = classIds(periodId);
    var closed = LMS.toStr(period.closed_on) ? LMS.jsonList(period.closed_class_ids).map(LMS.toStr) : ids;
    setClassStatus(closed.filter(function (id) { return ids.indexOf(id) !== -1; }), '운영');
    var skipped = assignments.restoreTemp(ids);
    patch(periodId, { status: '진행', closed_on: '', closed_class_ids: [] });
    recomputeResume(periodId);
    return { period: find(periodId), skipped: skipped };
  }

  function setClassStatus(ids, status) {
    saveTable('Classes', table('Classes').map(function (c) {
      return ids.indexOf(LMS.toStr(c.class_id)) === -1 ? c : Object.assign({}, c, { status: status });
    }));
  }

  function removeProblem(periodId) {
    if (!find(periodId)) return NO_PERIOD;
    var ids = classIds(periodId);
    var used = table('Lessons').some(function (l) { return ids.indexOf(LMS.toStr(l.class_id)) !== -1; });
    return used ? HAS_LESSONS : '';
  }

  /** Delete a period that has no lessons yet, with its exam-prep classes, placements, plans and homework. */
  function remove(periodId) {
    var problem = removeProblem(periodId);
    if (problem) throw new Error(problem);
    var ids = classIds(periodId);
    var keep = function (r) { return ids.indexOf(LMS.toStr(r.class_id)) === -1; };
    assignments.dropForClasses(ids);
    saveTable('Classes', table('Classes').filter(keep));
    saveTable('ClassSessions', table('ClassSessions').filter(keep));
    var items = table('HomeworkItems');
    var dropItems = items.filter(function (r) { return !keep(r); }).map(function (r) { return LMS.toStr(r.item_id); });
    saveTable('HomeworkItems', items.filter(keep));
    saveTable('HomeworkChecks', table('HomeworkChecks').filter(function (c) { return dropItems.indexOf(LMS.toStr(c.item_id)) === -1; }));
    saveTable('ClassPlans', table('ClassPlans').filter(keep));
    saveTable('PlanDrafts', table('PlanDrafts').filter(keep));
    saveTable('ExamPeriods', table('ExamPeriods').filter(function (r) { return !same(r.exam_period_id, periodId); }));
    return true;
  }

  /**
   * A class row was deleted: an exam-prep class's period recomputes its resume dates; a regular
   * class stops being suspended (and loses its resume date) in every period.
   */
  function forgetClass(cls) {
    if (isExamClass(cls)) {
      if (cls.exam_period_id) recomputeResume(cls.exam_period_id);
      return;
    }
    var cid = LMS.toStr(cls.class_id);
    var periods = table('ExamPeriods');
    var ts = ctx.now();
    var touched = false;
    periods.forEach(function (p) {
      var ids = LMS.suspendedClassIds(p);
      var others = function (map) {
        return keepKeys(map, Object.keys(map).filter(function (id) { return id !== cid; }));
      };
      var resume = LMS.jsonMap(p.class_resume_dates);
      var windows = LMS.jsonMap(p.class_windows);
      if (ids.indexOf(cid) === -1 && !(cid in resume) && !(cid in windows)) return;
      p.suspended_class_ids = ids.filter(function (id) { return id !== cid; });
      p.class_resume_dates = others(resume);
      p.class_windows = others(windows);
      p.updated_at = ts;
      touched = true;
    });
    if (touched) saveTable('ExamPeriods', periods);
  }

  var check = {
    remove: removeProblem
  };

  return {
    check: check,
    find: find,
    requirePeriod: requirePeriod,
    classes: classes,
    classIds: classIds,
    state: state,
    lastSuspendedDay: lastSuspendedDay,
    resumeDate: resumeDate,
    returns: returns,
    classContext: classContext,
    suspendedOn: suspendedOn,
    schoolExamLastDay: schoolExamLastDay,
    save: save,
    findOrCreateForDates: findOrCreateForDates,
    createClasses: createClasses,
    applyGroups: applyGroups,
    setSuspended: setSuspended,
    setClassWindows: setClassWindows,
    updateDates: updateDates,
    close: close,
    reopen: reopen,
    remove: remove,
    recomputeResume: recomputeResume,
    forgetClass: forgetClass
  };
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = LMS;
}
