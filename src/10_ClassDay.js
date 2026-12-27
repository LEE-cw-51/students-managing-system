/**
 * Class-day recording: load and save one class lesson date from the today screen.
 * Owns getTodayClassSession / saveTodaySession (and private recordStudents_). Copy between
 * ClassSessions and Lessons stays in 03_Sessions.js; this module only calls it.
 * Server-only: reads tables, so it is not imported by the browser.
 */
var LMS = (typeof LMS !== 'undefined') ? LMS : {};
if (typeof module !== 'undefined' && module.exports && typeof require === 'function') {
  LMS = require('./00_Core.js');
}

/**
 * ctx: table, requireClass, requireStudent, assignments, examPeriods_, sessionSync,
 * lessons ports from createLessons (getLessons, getClassSession, getClassSessionNotice,
 * saveClassSession, saveLessonsBatch), homework ports from createHomework
 * (getSessionHomework, applyClassDayHomework, homeworkReplaceOn_, enrichHomeworkItem_,
 * priorLessonDate_), studentBadgesOf(students), getClassPlan, setDailyPlanDone(classId, date, status).
 * Callers run commands inside the service transaction.
 */
LMS.createClassDayRecording = function (ctx) {
  var table = ctx.table;
  var assignments = ctx.assignments;
  var sessionSync = ctx.sessionSync;

  /** Students recorded for a class date: the roster plus anyone already recorded that day off it. */
  function recordStudents_(date, classId, lessons) {
    var targets = assignments.recordTargets(classId, date);
    var students = targets.students.slice();
    var allStudents = table('Students');
    lessons.forEach(function (l) {
      if (students.some(function (s) { return s.student_id === l.student_id; })) return;
      var extra = LMS.findById(allStudents, 'student_id', l.student_id);
      if (extra) students.push(Object.assign({}, extra, { off_roster: true }));
    });
    return { students: students, onLeave: targets.onLeave };
  }

  /** Books that can get progress on a date: those used that day, plus any the record already has. */
  function progressBooks_(cls, date, session, earlierSessions, planTexts) {
    var books = LMS.textbooksOn(LMS.classTextbooks(cls), date).filter(function (b) { return b.book_id; });
    var recordedOnly = session.book_progress.filter(function (p) {
      return !books.some(function (b) { return b.book_id === p.book_id; });
    });
    var known = LMS.classTextbooks(cls);
    return books.concat(recordedOnly).map(function (b) {
      var last = LMS.lastBookProgress(earlierSessions, b.book_id);
      var meta = known.filter(function (x) { return x.book_id === b.book_id; })[0] || b;
      return {
        book_id: b.book_id, name: b.name, from: LMS.toStr(meta.from), to: LMS.toStr(meta.to),
        plan: planTexts[b.book_id] || '',
        last: last ? { date: last.date, text: last.text } : null
      };
    });
  }

  /**
   * A student's own textbooks (개별 교재) on a class date: those in use that day, plus any the lesson
   * already has. Each carries its last progress before the date and its units, for the progress boxes.
   */
  function ownBooks_(student, classId, date, lesson) {
    var books = LMS.studentBooksOn(student, classId, date).map(function (b) { return { book_id: b.book_id, name: b.name }; });
    LMS.bookProgressList(lesson && lesson.own_book_progress).forEach(function (p) {
      if (!books.some(function (b) { return b.book_id === p.book_id; })) books.push({ book_id: p.book_id, name: p.name });
    });
    if (!books.length) return [];
    var last = LMS.lastOwnBookProgress(table('Lessons').filter(function (l) {
      return LMS.toStr(l.student_id) === LMS.toStr(student.student_id);
    }), date);
    var units = LMS.studentCurriculum(student);
    return books.map(function (b) {
      return Object.assign({}, b, {
        last: last[b.book_id] || null,
        units: units.filter(function (u) { return u.book_id === b.book_id; }).map(function (u) {
          return { unit_id: u.unit_id, title: u.title, completed: u.completed };
        })
      });
    });
  }

  function getTodayClassSession(date, classId) {
    var cls = ctx.requireClass(classId);
    var periods = ctx.examPeriods_();
    var lessons = ctx.getLessons(date, classId);
    var targets = recordStudents_(date, classId, lessons);
    var students = targets.students;
    var onLeave = targets.onLeave.map(function (s) { return { student_id: s.student_id, name: s.name }; });
    var byStudent = {};
    lessons.forEach(function (l) {
      var testOwn = LMS.toStr(l.test_own) === 'Y';
      byStudent[l.student_id] = Object.assign({}, l, {
        progress_own: LMS.toStr(l.progress_own) === 'Y' ? 'Y' : '',
        test_own: testOwn ? 'Y' : '',
        test_title: testOwn ? LMS.toStr(l.test_title) : ''
      });
    });
    var prevMeeting = LMS.previousMeetingDateFor(cls, date, periods);
    var earlierSessions = table('ClassSessions').filter(function (r) {
      return LMS.toStr(r.class_id) === LMS.toStr(classId) && LMS.toStr(r.lesson_date) < date && LMS.toStr(r.progress);
    }).sort(function (a, b) { return LMS.toStr(b.lesson_date).localeCompare(LMS.toStr(a.lesson_date)); });
    var lastSession = earlierSessions[0];
    var priorDate = ctx.priorLessonDate_(cls, date);
    var priorHomework = priorDate ? ctx.getSessionHomework(priorDate, classId) : null;
    var todayHomework = ctx.getSessionHomework(date, classId);
    var priorChecksByStudent = {};
    var priorItemsByStudent = {};
    var priorReplaceByStudent = {};
    if (priorHomework) {
      students.forEach(function (s) {
        var replace = ctx.homeworkReplaceOn_(priorDate, classId, s.student_id);
        priorReplaceByStudent[s.student_id] = LMS.normalizeHomeworkReplaceClass(replace);
        // Personal-only list (same shape as today_homework); UI merges with class items when needed.
        priorItemsByStudent[s.student_id] = (priorHomework.items || []).filter(function (it) {
          return LMS.toStr(it.student_id) === LMS.toStr(s.student_id);
        }).map(ctx.enrichHomeworkItem_);
        var effective = LMS.homeworkItemsForStudent(priorHomework.items || [], s.student_id, replace);
        var map = {};
        effective.forEach(function (it) {
          if (!it.item_id) return;
          var hit = (priorHomework.checks || []).filter(function (c) {
            return LMS.toStr(c.item_id) === LMS.toStr(it.item_id) &&
              LMS.toStr(c.student_id) === LMS.toStr(s.student_id);
          })[0];
          map[it.item_id] = hit ? LMS.homeworkGrade(hit.status) : '';
        });
        priorChecksByStudent[s.student_id] = map;
      });
    }
    // Students who were 결석 the day the homework was given: they start ungraded, not at the default A.
    var absentOnAssigned = {};
    if (priorHomework) {
      ctx.getLessons(priorDate, classId).forEach(function (l) {
        if (LMS.toStr(l.attendance) === '결석') absentOnAssigned[LMS.toStr(l.student_id)] = true;
      });
    }
    var badgesByStudent = ctx.studentBadgesOf ? ctx.studentBadgesOf(students) : {};
    var todayPersonalByStudent = {};
    var todayReplaceByStudent = {};
    students.forEach(function (s) {
      var lesson = byStudent[s.student_id];
      todayReplaceByStudent[s.student_id] = lesson
        ? LMS.normalizeHomeworkReplaceClass(lesson.homework_replace_class)
        : '';
      todayPersonalByStudent[s.student_id] = (todayHomework.items || []).filter(function (it) {
        return LMS.toStr(it.student_id) === LMS.toStr(s.student_id);
      }).map(ctx.enrichHomeworkItem_);
    });
    var suspension = LMS.toStr(cls.class_type) === '시험대비' ? null : LMS.classSuspensionOn(cls, date, periods);
    var cancellation = LMS.classCancellationOn(cls, date);
    var dailyPlan = ctx.getClassPlan(classId, '일간', date);
    var curriculum = LMS.classCurriculum(cls);
    var session = ctx.getClassSession(date, classId);
    return {
      class: Object.assign({}, cls, { schedule: LMS.classSchedule(cls), schedule_label: LMS.scheduleLabel(LMS.classSchedule(cls)) }),
      date: date,
      time: LMS.classTimeOn(cls, date),
      meets: LMS.classMeetsOnDate(cls, date, periods),
      suspension: suspension ? { title: suspension.title, start_date: suspension.start_date, end_date: suspension.end_date } : null,
      cancellation: cancellation ? { date: cancellation.date, reason: LMS.toStr(cancellation.reason) } : null,
      prev_meeting: prevMeeting,
      next_meeting: LMS.nextMeetingDateFor(cls, LMS.addDays(date, 1), periods),
      last_progress: lastSession ? { date: lastSession.lesson_date, progress: lastSession.progress, by_book: LMS.bookProgressList(lastSession.book_progress).length > 0 } : null,
      progress_books: progressBooks_(cls, date, session, earlierSessions, LMS.planProgressByBook(dailyPlan, curriculum)),
      session: session,
      class_notice: ctx.getClassSessionNotice(date, classId),
      daily_plan: dailyPlan ? Object.assign({}, dailyPlan, {
        unit_titles: LMS.unitTitles(curriculum, LMS.jsonList(dailyPlan.unit_ids)),
        done_status: LMS.toStr(dailyPlan.done_status)
      }) : null,
      prior_homework: priorHomework ? {
        assigned_date: priorDate,
        items: (priorHomework.class_items || priorHomework.items.filter(LMS.isClassHomeworkItem)),
        personal_items_by_student: priorItemsByStudent,
        replace_by_student: priorReplaceByStudent,
        absent_on_assigned: absentOnAssigned,
        from_legacy: priorHomework.from_legacy,
        has_checks: Object.keys(priorChecksByStudent).some(function (sid) {
          return Object.keys(priorChecksByStudent[sid]).some(function (itemId) {
            return !!priorChecksByStudent[sid][itemId];
          });
        }),
        checks_by_student: priorChecksByStudent
      } : null,
      homework_books: LMS.homeworkBooks(LMS.textbooksOn(LMS.classTextbooks(cls), date), todayHomework.items.filter(LMS.isClassHomeworkItem)),
      today_homework: {
        lesson_date: date,
        items: (todayHomework.class_items || todayHomework.items.filter(LMS.isClassHomeworkItem)),
        personal_items_by_student: todayPersonalByStudent,
        replace_by_student: todayReplaceByStudent,
        from_legacy: todayHomework.from_legacy
      },
      students: students.map(function (s) {
        return Object.assign({}, s, {
          lesson: byStudent[s.student_id] || null,
          badges: badgesByStudent[LMS.toStr(s.student_id)] || [],
          own_books: ownBooks_(s, classId, date, byStudent[s.student_id]),
          // Books the student's own homework may use besides the class's: their 개별 교재 that day,
          // and any their stored items of the day already have.
          own_homework_books: LMS.homeworkBooks(LMS.studentBooksOn(s, classId, date), todayPersonalByStudent[s.student_id]).filter(function (b) {
            return !LMS.classTextbooks(cls).some(function (c) { return c.book_id === b.book_id; });
          }),
          class_books_too: LMS.studentBooksWithClass(s) ? 'Y' : ''
        });
      }),
      on_leave: onLeave,
      recorded_count: lessons.length,
      total_count: students.length
    };
  }

  /**
   * Save one class lesson from the today screen in a single transaction:
   * applyClassDayHomework (prior checks + today's homework) → class session → every student row.
   * Roster and lesson rows are validated in this transaction so a bad score rolls homework back.
   */
  function saveTodaySession(payload) {
    var p = payload || {};
    var date = LMS.toStr(p.lesson_date);
    var classId = LMS.toStr(p.class_id);
    if (!LMS.isIsoDate(date)) throw new Error('수업 날짜가 올바르지 않습니다.');
    var cls = ctx.requireClass(classId);
    var existingSession = sessionSync.find(date, classId);
    var sessionInput = LMS.resolveBookProgress(
      LMS.validateClassSessionInput(Object.assign({}, p.session || {}, { lesson_date: date, class_id: classId })), cls, existingSession);
    var students = Array.isArray(p.students) ? p.students : [];
    if (!students.length) throw new Error('저장할 학생이 없습니다.');
    var maxScore = sessionInput.test_max_score !== undefined ? sessionInput.test_max_score
      : (existingSession ? existingSession.test_max_score : '');
    var difficulty = sessionInput.test_difficulty !== undefined ? sessionInput.test_difficulty
      : (existingSession ? existingSession.test_difficulty : '');
    var classProgress = LMS.toStr(sessionInput.progress !== undefined ? sessionInput.progress
      : (existingSession ? existingSession.progress : '')).trim();
    var allowed = recordStudents_(date, classId, ctx.getLessons(date, classId)).students;
    var requireAllowed = function (studentId) {
      var student = ctx.requireStudent(studentId);
      if (!allowed.some(function (a) { return LMS.toStr(a.student_id) === LMS.toStr(studentId); })) {
        throw new Error('이 반 명단에 없는 학생입니다: ' + student.name);
      }
    };
    // Roster first so prior checks and lesson rows share the same gate before any write.
    students.forEach(function (s) { requireAllowed(s.student_id); });

    var hw = ctx.applyClassDayHomework({
      date: date,
      classId: classId,
      homework_items: p.homework_items,
      students: students,
      prior: p.prior || {},
      assertStudent: requireAllowed
    });
    var classItems = hw.classItems;
    var personalByStudent = hw.personalByStudent;
    var grades = hw.grades;

    var buildRow = function (s, grade) {
      var absent = LMS.toStr(s.attendance) === '결석';
      var tested = !absent && LMS.toStr(s.test_status) === '실시';
      var ownPaper = tested && LMS.toStr(s.test_own) === 'Y';
      var sid = LMS.toStr(s.student_id);
      if (ownPaper && LMS.isBlank(s.test_max_score)) {
        var who = LMS.findById(table('Students'), 'student_id', sid);
        throw new Error((who ? who.name : sid) + ' 학생 시험지 만점을 입력해 주세요.');
      }
      if (tested && !ownPaper && LMS.isBlank(maxScore)) throw new Error('테스트 만점을 입력해 주세요.');
      var replace = LMS.normalizeHomeworkReplaceClass(s.homework_replace_class);
      var rowItems = replace ? personalByStudent[sid] : classItems.concat(personalByStudent[sid]);
      var ownText = LMS.toStr(s.progress).trim();
      // Own progress equal to the class progress would stop following later class edits.
      var own = LMS.toStr(s.progress_own) === 'Y' && ownText !== '' && ownText !== classProgress;
      var row = {
        lesson_date: date,
        class_id: classId,
        student_id: sid,
        attendance: absent ? '결석' : '출석',
        test_status: tested ? '실시' : '미실시',
        test_score: tested ? s.test_score : '',
        test_max_score: !tested ? '' : (ownPaper ? s.test_max_score : maxScore),
        test_difficulty: !tested ? '' : (ownPaper ? LMS.toStr(s.test_difficulty) : difficulty),
        test_own: ownPaper ? 'Y' : '',
        test_title: ownPaper ? LMS.toStr(s.test_title) : '',
        // validateLessonInput turns a 결석 row's grade into the 결석 mark.
        assignment_completion: LMS.toStr(s.assignment_completion) || grade || '',
        concentration: absent ? 'ABSENT' : LMS.toStr(s.concentration),
        homework: LMS.joinHomeworkTitles(rowItems),
        special_note: LMS.toStr(s.special_note),
        student_notice: LMS.toStr(s.student_notice),
        homework_replace_class: replace,
        progress_own: own ? 'Y' : ''
      };
      // Rows without their own progress send none, so the class progress is copied onto them.
      if (own) row.progress = LMS.toStr(s.progress);
      // 개별 교재: the lessons module settles the list and what it does to the progress.
      if (Array.isArray(s.own_book_progress)) row.own_book_progress = s.own_book_progress;
      return row;
    };
    // Validate every row so a bad score rolls back the homework writes in this transaction.
    students.forEach(function (s) {
      LMS.validateLessonInput(buildRow(s, ''));
    });

    ctx.saveClassSession(sessionInput);
    var saved = ctx.saveLessonsBatch(students.map(function (s) {
      return buildRow(s, grades[LMS.toStr(s.student_id)]);
    }));
    // Personal items / replace flags may have landed after the first homework sync.
    sessionSync.afterHomeworkChanged(date, classId);
    var plan = Object.prototype.hasOwnProperty.call(p, 'plan_done_status') && ctx.setDailyPlanDone
      ? ctx.setDailyPlanDone(classId, date, p.plan_done_status) : null;
    return { saved_count: saved.length, grades: grades, lessons: saved, daily_plan: plan };
  }

  return {
    getTodayClassSession: getTodayClassSession,
    saveTodaySession: saveTodaySession
  };
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = LMS;
}
