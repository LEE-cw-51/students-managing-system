/**
 * Read models for the class and student workspaces (React screens).
 * Built on the service internals passed in by LMS.createService.
 */
var LMS = (typeof LMS !== 'undefined') ? LMS : {};
if (typeof module !== 'undefined' && module.exports && typeof require === 'function') {
  LMS = require('./00_Core.js');
}

LMS.createViews = function (ctx) {
  var table = ctx.table;
  var store = ctx.store;

  function pct(done, total) {
    return total ? Math.round((done / total) * 100) : null;
  }

  function classRow(classId) {
    var cls = ctx.requireClass(classId);
    var schedule = LMS.classSchedule(cls);
    return Object.assign({}, cls, {
      schedule: schedule,
      schedule_label: LMS.scheduleLabel(schedule),
      class_type: LMS.toStr(cls.class_type) || '정규',
      textbooks: LMS.classTextbooks(cls),
      curriculum: LMS.classCurriculum(cls),
      textbook_timeline: LMS.textbookTimeline(cls.textbook_history)
    });
  }

  function classLessons(classId, start, end) {
    return table('Lessons').filter(function (row) {
      return LMS.toStr(row.class_id) === LMS.toStr(classId) && LMS.inRange(row.lesson_date, start, end);
    });
  }

  function homeworkByDate(classId, start, end) {
    var items = table('HomeworkItems').filter(function (row) {
      return LMS.toStr(row.class_id) === LMS.toStr(classId) && LMS.inRange(row.lesson_date, start, end);
    });
    var checks = table('HomeworkChecks');
    var checkByKey = {};
    checks.forEach(function (c) { checkByKey[LMS.toStr(c.item_id) + '|' + LMS.toStr(c.student_id)] = c; });
    var byDate = {};
    items.forEach(function (it) {
      var d = LMS.toStr(it.lesson_date);
      if (!byDate[d]) byDate[d] = [];
      byDate[d].push(it);
    });
    Object.keys(byDate).forEach(function (d) {
      byDate[d].sort(function (a, b) {
        var so = Number(a.sort_order || 0) - Number(b.sort_order || 0);
        if (so) return so;
        var aPers = LMS.toStr(a.student_id) ? 1 : 0;
        var bPers = LMS.toStr(b.student_id) ? 1 : 0;
        if (aPers !== bPers) return aPers - bPers;
        return LMS.toStr(a.item_id).localeCompare(LMS.toStr(b.item_id));
      });
    });
    return { byDate: byDate, checkByKey: checkByKey };
  }

  function replaceFlagsByLesson_(classId, from, to) {
    var flags = {};
    table('Lessons').forEach(function (row) {
      if (classId && LMS.toStr(row.class_id) !== LMS.toStr(classId)) return;
      if (!LMS.inRange(row.lesson_date, from, to)) return;
      flags[LMS.toStr(row.lesson_date) + '|' + LMS.toStr(row.class_id) + '|' + LMS.toStr(row.student_id)] =
        LMS.normalizeHomeworkReplaceClass(row.homework_replace_class);
    });
    return flags;
  }

  /**
   * Checked homework cells for 숙제 통계: items given in [from, to] (optionally one class) joined
   * with their check rows, kept only when the student was in that class on the lesson date and the
   * item applies to that student (class item unless replace, or that student's personal item).
   * q: { classId?, studentId?, from, to }
   */
  function homeworkCells_(q) {
    var classId = LMS.toStr(q.classId);
    var studentId = LMS.toStr(q.studentId);
    var itemsByDateClass = {};
    var itemById = {};
    table('HomeworkItems').forEach(function (it) {
      if (classId && LMS.toStr(it.class_id) !== classId) return;
      if (!LMS.inRange(it.lesson_date, q.from, q.to)) return;
      itemById[LMS.toStr(it.item_id)] = it;
      var dk = LMS.toStr(it.lesson_date) + '|' + LMS.toStr(it.class_id);
      if (!itemsByDateClass[dk]) itemsByDateClass[dk] = [];
      itemsByDateClass[dk].push(it);
    });
    var replaceFlags = replaceFlagsByLesson_(classId, q.from, q.to);
    var byKey = {};
    var member = {};
    var effectiveCache = {};
    table('HomeworkChecks').forEach(function (c) {
      var sid = LMS.toStr(c.student_id);
      var itemId = LMS.toStr(c.item_id);
      var it = itemById[itemId];
      if (!it || (studentId && sid !== studentId)) return;
      var date = LMS.toStr(it.lesson_date);
      var cid = LMS.toStr(it.class_id);
      var memberKey = sid + '|' + cid + '|' + date;
      if (!Object.prototype.hasOwnProperty.call(member, memberKey)) {
        member[memberKey] = ctx.assignments.inClassOn(sid, cid, date);
      }
      if (!member[memberKey]) return;
      var effKey = date + '|' + cid + '|' + sid;
      if (!Object.prototype.hasOwnProperty.call(effectiveCache, effKey)) {
        var replace = replaceFlags[effKey] || '';
        effectiveCache[effKey] = LMS.homeworkItemsForStudent(itemsByDateClass[date + '|' + cid] || [], sid, replace);
      }
      if (!effectiveCache[effKey].some(function (row) { return LMS.toStr(row.item_id) === itemId; })) return;
      byKey[itemId + '|' + sid] = {
        item_id: itemId,
        student_id: sid,
        class_id: cid,
        lesson_date: date,
        status: LMS.toStr(c.status)
      };
    });
    return Object.keys(byKey).map(function (k) { return byKey[k]; });
  }

  /** 숙제 통계 over store-backed cells: { cells, done, checked, rate, average } with tone on each cell. */
  function homeworkStats_(q) {
    return LMS.homeworkStats(homeworkCells_(q));
  }

  function nextMeeting(cls, fromDate) {
    var periods = ctx.examPeriods();
    var cur = fromDate;
    for (var i = 0; i < 60; i++) {
      if (LMS.classMeetsOnDate(cls, cur, periods)) {
        return { date: cur, time: LMS.classTimeOn(cls, cur) };
      }
      cur = LMS.addDays(cur, 1);
    }
    return null;
  }

  /** Class list with today's roster size and next meeting. */
  function getClassList(filter) {
    filter = filter || {};
    var today = store.today();
    var type = LMS.toStr(filter.class_type);
    return table('Classes').filter(function (c) {
      if (type && (LMS.toStr(c.class_type) || '정규') !== type) return false;
      if (filter.status && LMS.toStr(c.status) !== filter.status) return false;
      return true;
    }).map(function (c) {
      var schedule = LMS.classSchedule(c);
      var roster = ctx.assignments.members(c.class_id, today);
      return {
        class_id: c.class_id,
        class_name: c.class_name,
        grade: c.grade,
        teacher: c.teacher,
        textbook: c.textbook,
        textbooks: LMS.classTextbooks(c),
        current_progress: c.current_progress,
        status: c.status,
        class_type: LMS.toStr(c.class_type) || '정규',
        exam_period_id: LMS.toStr(c.exam_period_id),
        start_date: LMS.toStr(c.start_date),
        end_date: LMS.toStr(c.end_date),
        schedule: schedule,
        schedule_label: LMS.scheduleLabel(schedule),
        student_count: roster.length,
        next: LMS.toStr(c.status) === '운영' ? nextMeeting(c, today) : null,
        exam: ctx.periods.classContext(c, today)
      };
    }).sort(function (a, b) {
      if (a.status !== b.status) return a.status === '운영' ? -1 : 1;
      return LMS.toStr(a.class_name).localeCompare(LMS.toStr(b.class_name), 'ko');
    });
  }

  function sessionSummary(classId, date, roster) {
    var session = ctx.getClassSession(date, classId);
    var lessons = table('Lessons').filter(function (l) {
      return LMS.toStr(l.class_id) === LMS.toStr(classId) && LMS.toStr(l.lesson_date) === date;
    });
    var absent = lessons.filter(function (l) { return LMS.toStr(l.attendance) === '결석'; }).length;
    return {
      date: date,
      progress: session.progress,
      content: session.content,
      test_title: session.test_title,
      test_max_score: session.test_max_score,
      test_difficulty: session.test_difficulty,
      test_scope: session.test_scope,
      class_notice: session.class_notice,
      recorded_count: lessons.length,
      present_count: lessons.length - absent,
      absent_count: absent,
      own_progress_count: lessons.filter(function (l) { return LMS.toStr(l.progress_own) === 'Y'; }).length,
      roster_count: roster.length
    };
  }

  /** Class-level score stats leave out students who sat their own paper. */
  function classPaperLessons_(lessons) {
    return lessons.filter(function (l) { return !LMS.lessonTestPaper(l).own; });
  }

  /** Header + overview tab data. */
  function getClassOverview(classId) {
    var cls = classRow(classId);
    var today = store.today();
    var roster = ctx.assignments.recordTargets(classId, today).students;
    var monthStart = today.slice(0, 8) + '01';
    var lessons = classLessons(classId, monthStart, today);
    var collected = LMS.collectRawScoresForStats(classPaperLessons_(lessons));
    var scores = LMS.computeScoreStats(collected.comparable ? collected.scores : []);

    var homework = homeworkStats_({ classId: classId, from: monthStart, to: today });

    var sessionDates = {};
    table('ClassSessions').forEach(function (r) {
      if (LMS.toStr(r.class_id) === LMS.toStr(classId) && LMS.toStr(r.lesson_date) <= today) sessionDates[r.lesson_date] = true;
    });
    classLessons(classId, '', today).forEach(function (l) { sessionDates[l.lesson_date] = true; });
    var recent = Object.keys(sessionDates).sort().reverse().slice(0, 3).map(function (d) {
      return sessionSummary(classId, d, roster);
    });

    var week = LMS.weekRange(today);
    var upcoming = LMS.toStr(cls.status) === '운영' ? nextMeeting(cls, today) : null;
    var itemIds = {};
    table('HomeworkItems').forEach(function (it) { if (LMS.toStr(it.class_id) === LMS.toStr(classId)) itemIds[LMS.toStr(it.item_id)] = true; });
    var hasLessons = table('Lessons').some(function (l) { return LMS.toStr(l.class_id) === LMS.toStr(classId); }) ||
      table('HomeworkChecks').some(function (c) { return itemIds[LMS.toStr(c.item_id)]; });
    return {
      exams: upcomingExamsFor(roster, 60),
      class: cls,
      today: today,
      has_lessons: hasLessons,
      roster: roster.map(function (s) {
        return { student_id: s.student_id, name: s.name, grade: s.grade, school: s.school, status: s.status };
      }),
      next: upcoming,
      exam: ctx.periods.classContext(cls, today),
      month: {
        lesson_count: Object.keys(lessons.reduce(function (m, l) { m[l.lesson_date] = 1; return m; }, {})).length,
        attendance_rate: LMS.attendanceRate(lessons),
        homework_rate: homework.rate,
        homework_average: homework.average,
        test_average: scores.average,
        test_average_display: collected.comparable ? scores.average_display : '-'
      },
      recent: recent,
      current_unit: ctx.currentUnit ? ctx.currentUnit(classId) : null,
      plans: {
        next_day: upcoming ? ctx.getClassPlan(classId, '일간', upcoming.date) : null,
        // Weeks are summaries of their day plans; an old hand-written week plan still wins.
        week: ctx.getClassPlan(classId, '주간', week.start) || weekSummary(classId, week),
        month: ctx.getClassPlan(classId, '월간', today.slice(0, 7))
      }
    };
  }

  function weekSummary(classId, week) {
    var days = ctx.getClassPlans({ class_id: classId, period_type: '일간', start: week.start, end: week.end })
      .sort(function (a, b) { return LMS.toStr(a.period_key).localeCompare(LMS.toStr(b.period_key)); });
    if (!days.length) return null;
    return { title: days.map(function (p) { return LMS.toStr(p.title || p.content); }).filter(Boolean).join(' → ') };
  }

  /** Meeting dates (scheduled or recorded) with session data and the matching daily plan. */
  function getClassProgressLog(classId, range) {
    var cls = classRow(classId);
    range = range || {};
    var today = store.today();
    var end = LMS.toStr(range.end) || today;
    var start = LMS.toStr(range.start) || LMS.addDays(end, -90);
    var dates = {};
    // Scheduled-but-unrecorded dates only count from when the class existed (or its first record).
    var floor = LMS.toStr(cls.created_at).slice(0, 10);
    classLessons(classId, '', end).forEach(function (l) {
      if (!floor || LMS.toStr(l.lesson_date) < floor) floor = LMS.toStr(l.lesson_date);
    });
    LMS.classMeetingDatesFor(cls, floor && floor > start ? floor : start, end, ctx.examPeriods()).forEach(function (d) { dates[d] = 'scheduled'; });
    table('ClassSessions').forEach(function (r) {
      if (LMS.toStr(r.class_id) === LMS.toStr(classId) && LMS.inRange(r.lesson_date, start, end)) dates[r.lesson_date] = 'recorded';
    });
    classLessons(classId, start, end).forEach(function (l) { dates[l.lesson_date] = 'recorded'; });
    var plans = ctx.getClassPlans({ class_id: classId, period_type: '일간', start: start, end: end });
    var planByDate = {};
    plans.forEach(function (p) { planByDate[p.period_key] = p; });
    return {
      class: cls,
      start: start,
      end: end,
      rows: Object.keys(dates).sort().reverse().map(function (d) {
        var roster = ctx.assignments.recordTargets(classId, d).students;
        var summary = sessionSummary(classId, d, roster);
        var plan = planByDate[d];
        return Object.assign(summary, {
          weekday: LMS.weekdayName(d),
          time: LMS.classTimeOn(cls, d),
          has_record: summary.recorded_count > 0 || !!(summary.progress || summary.content || summary.test_title || summary.test_scope),
          plan: plan ? { plan_id: plan.plan_id, title: plan.title, content: plan.content, objectives: plan.objectives } : null
        });
      })
    };
  }

  /** Homework items per lesson date x student completion. */
  function getClassHomeworkLog(classId, range) {
    classRow(classId);
    range = range || {};
    var today = store.today();
    var end = LMS.toStr(range.end) || today;
    var start = LMS.toStr(range.start) || LMS.addDays(end, -42);
    var hw = homeworkByDate(classId, start, end);
    var replaceFlags = replaceFlagsByLesson_(classId, start, end);
    var students = {};
    ctx.assignments.recordTargets(classId, end).students.forEach(function (s) { students[s.student_id] = s; });
    var allStudents = table('Students');
    var checkedByDate = {};
    homeworkStats_({ classId: classId, from: start, to: end }).cells.forEach(function (c) {
      (checkedByDate[c.lesson_date] = checkedByDate[c.lesson_date] || []).push(c);
    });
    var rows = Object.keys(hw.byDate).sort().reverse().map(function (d) {
      var items = hw.byDate[d];
      var classItems = items.filter(LMS.isClassHomeworkItem);
      var roster = ctx.assignments.recordTargets(classId, d).students;
      roster.forEach(function (s) { if (!students[s.student_id]) students[s.student_id] = s; });
      var cells = {};
      roster.forEach(function (s) {
        var replace = replaceFlags[d + '|' + LMS.toStr(classId) + '|' + LMS.toStr(s.student_id)] || '';
        var effective = LMS.homeworkItemsForStudent(items, s.student_id, replace);
        var cell = { done: 0, total: effective.length, checked: 0, absent: 0, missing: [], grades: [], letter: '', tone: 'muted', replace_class: !!replace };
        var letters = [];
        effective.forEach(function (it) {
          var c = hw.checkByKey[LMS.toStr(it.item_id) + '|' + LMS.toStr(s.student_id)];
          var grade = c ? LMS.homeworkGrade(c.status) : '';
          var away = !!c && LMS.isAbsentMark(c.status);
          if (away) cell.absent += 1;
          cell.grades.push({ title: it.title, grade: away ? LMS.ABSENT_LABEL : grade, tone: LMS.homeworkGradeTone(grade), absent: away });
          if (!grade) return;
          cell.checked += 1;
          letters.push(grade);
          if (LMS.isHomeworkDone(grade)) cell.done += 1;
          else cell.missing.push(it.title);
        });
        cell.letter = LMS.aggregateAssignmentGrades(letters).grade;
        cell.tone = LMS.homeworkGradeTone(cell.checked ? cell.letter : '');
        cells[s.student_id] = cell;
      });
      var homework = LMS.homeworkStats(checkedByDate[d]);
      return {
        date: d,
        weekday: LMS.weekdayName(d),
        items: classItems.map(function (it) {
          return { item_id: it.item_id, book_id: LMS.toStr(it.book_id), title: it.title, scope: 'class', student_id: '' };
        }),
        personal_items: items.filter(function (it) { return !LMS.isClassHomeworkItem(it); }).map(function (it) {
          return {
            item_id: it.item_id,
            book_id: LMS.toStr(it.book_id),
            title: it.title,
            scope: 'student',
            student_id: LMS.toStr(it.student_id)
          };
        }),
        cells: cells,
        checked: homework.checked > 0,
        rate: homework.rate,
        average: homework.average
      };
    });
    return {
      start: start,
      end: end,
      students: Object.keys(students).map(function (id) {
        var s = students[id] || LMS.findById(allStudents, 'student_id', id);
        return { student_id: id, name: s ? s.name : id };
      }).sort(function (a, b) { return LMS.toStr(a.name).localeCompare(LMS.toStr(b.name), 'ko'); }),
      rows: rows
    };
  }

  function testRowsFor(classId, date) {
    return table('Lessons').filter(function (l) {
      return LMS.toStr(l.class_id) === LMS.toStr(classId) && LMS.toStr(l.lesson_date) === date;
    });
  }

  /** One row per lesson date where a test was given. */
  function getClassTests(classId, range) {
    classRow(classId);
    range = range || {};
    var today = store.today();
    var end = LMS.toStr(range.end) || today;
    var start = LMS.toStr(range.start) || LMS.addDays(end, -180);
    var dates = {};
    classLessons(classId, start, end).forEach(function (l) {
      if (LMS.toStr(l.test_status) === '실시') dates[l.lesson_date] = true;
    });
    return {
      start: start,
      end: end,
      rows: Object.keys(dates).sort().reverse().map(function (d) {
        var session = ctx.getClassSession(d, classId);
        var lessons = testRowsFor(classId, d);
        var taken = lessons.filter(function (l) { return LMS.toStr(l.test_status) === '실시'; });
        var onClassPaper = taken.filter(function (l) { return !LMS.lessonTestPaper(l, session).own; });
        // Average / high / low are of the class paper; students on another paper are counted apart.
        var scores = onClassPaper.map(function (l) { return LMS.toNum(l.test_score); }).filter(function (n) { return n !== null; });
        var stats = LMS.computeScoreStats(scores);
        return {
          date: d,
          weekday: LMS.weekdayName(d),
          title: session.test_title,
          scope: session.test_scope,
          max_score: session.test_max_score || LMS.modeValue(onClassPaper.map(function (l) { return LMS.toStr(l.test_max_score); })),
          difficulty: session.test_difficulty,
          taken_count: taken.length,
          other_paper_count: taken.length - onClassPaper.length,
          not_taken_count: lessons.length - taken.length,
          average: stats.average,
          high: stats.high,
          low: stats.low
        };
      })
    };
  }

  function byScoreDesc_(a, b) {
    if (a.score === null && b.score !== null) return 1;
    if (b.score === null && a.score !== null) return -1;
    return (b.score || 0) - (a.score || 0) || LMS.toStr(a.name).localeCompare(LMS.toStr(b.name), 'ko');
  }

  function getClassTestDetail(classId, date) {
    classRow(classId);
    if (!LMS.isIsoDate(date)) throw new Error('날짜 형식이 올바르지 않습니다.');
    var session = ctx.getClassSession(date, classId);
    var students = table('Students');
    var lessons = testRowsFor(classId, date);
    var papers = {};
    var rows = lessons.map(function (l) {
      var s = LMS.findById(students, 'student_id', l.student_id);
      // Not-taken rows carry no own paper, so they list under the class paper.
      var paper = LMS.lessonTestPaper(l, session);
      if (!papers[paper.key]) {
        papers[paper.key] = { key: paper.key, own: paper.own, title: paper.title, max: paper.max, difficulty: paper.difficulty, rows: [] };
      }
      var row = {
        student_id: l.student_id,
        name: s ? s.name : l.student_id,
        attendance: l.attendance,
        test_status: l.test_status,
        score: LMS.toStr(l.test_status) === '실시' ? LMS.toNum(l.test_score) : null,
        max_score: LMS.toNum(l.test_max_score),
        paper_key: paper.key,
        paper_title: paper.title,
        own_paper: paper.own
      };
      papers[paper.key].rows.push(row);
      return row;
    }).sort(byScoreDesc_);
    // Same competition rank as getStudentGrades, among the students on the same paper. Ties share a rank.
    // Absent and not-taken rows have a null score, so they get no rank.
    var list = Object.keys(papers).map(function (k) {
      var p = papers[k];
      var scores = p.rows.map(function (r) { return r.score; }).filter(function (n) { return n !== null; });
      p.rows.forEach(function (r) {
        r.rank = r.score === null ? null : scores.filter(function (n) { return n > r.score; }).length + 1;
      });
      p.rows.sort(byScoreDesc_);
      p.stats = LMS.computeScoreStats(scores);
      return p;
    }).sort(function (a, b) {
      if (a.own !== b.own) return a.own ? 1 : -1;
      return LMS.toStr(a.title).localeCompare(LMS.toStr(b.title), 'ko');
    });
    var classPaper = papers['class'];
    return {
      date: date,
      session: session,
      stats: classPaper ? classPaper.stats : LMS.computeScoreStats([]),
      rows: rows,
      papers: list
    };
  }

  /** Month-by-month attendance / homework / test averages for the stats tab. */
  function getClassTrend(classId, months) {
    classRow(classId);
    months = Math.min(Math.max(Number(months) || 6, 1), 12);
    var today = store.today();
    var y = Number(today.slice(0, 4));
    var m = Number(today.slice(5, 7));
    var out = [];
    for (var i = months - 1; i >= 0; i--) {
      var mm = m - i;
      var yy = y;
      while (mm < 1) { mm += 12; yy -= 1; }
      var range = LMS.monthRange(yy, mm);
      var lessons = classLessons(classId, range.start, range.end);
      var collected = LMS.collectRawScoresForStats(classPaperLessons_(lessons));
      var scores = LMS.computeScoreStats(collected.comparable ? collected.scores : []);
      var homework = homeworkStats_({ classId: classId, from: range.start, to: range.end });
      var assignTotal = 0;
      var assignA = 0;
      lessons.forEach(function (l) {
        var code = LMS.assignmentCode(l.assignment_completion);
        if (!code) return;
        assignTotal += 1;
        if (code === 'A') assignA += 1;
      });
      out.push({
        year: yy,
        month: mm,
        label: mm + '월',
        lesson_days: Object.keys(lessons.reduce(function (acc, l) { acc[l.lesson_date] = 1; return acc; }, {})).length,
        attendance_rate: LMS.attendanceRate(lessons),
        homework_rate: homework.rate,
        homework_average: homework.average,
        assignment_a_rate: pct(assignA, assignTotal),
        test_average: scores.average,
        test_comparable: collected.comparable
      });
    }
    return { months: out };
  }

  /** Roster with relation rows for the students tab (current and past). */
  function getClassMembers(classId) {
    var cls = classRow(classId);
    var today = store.today();
    var students = table('Students');
    var classes = table('Classes');
    var placements = ctx.assignments.classPlacements(classId, today);
    var isExamClass = LMS.toStr(cls.class_type) === '시험대비';
    var period = isExamClass && cls.exam_period_id ? ctx.periods.find(cls.exam_period_id) : null;
    var row = function (r, active) {
      var s = LMS.findById(students, 'student_id', r.student_id) || {};
      var source = r.source_class_id ? LMS.findById(classes, 'class_id', r.source_class_id) : null;
      return {
        rel_id: r.id,
        student_id: r.student_id,
        name: s.name || r.student_id,
        grade: s.grade || '',
        school: s.school || '',
        student_status: s.status || '',
        parent_phone: s.parent_phone || '',
        start_date: r.start_date,
        end_date: r.end_date,
        rel_status: r.status,
        assignment_type: LMS.toStr(r.assignment_type) || '정규',
        source_class_id: LMS.toStr(r.source_class_id),
        source_class_name: source ? source.class_name : '',
        active: active,
        removable: ctx.relRemovable ? ctx.relRemovable(r) : false,
        own_textbooks: LMS.studentBooksOn(s, classId, today).map(function (b) { return b.name; }),
        other_classes: activeRels_(r.student_id, today).filter(function (o) {
          return LMS.toStr(o.class_id) !== LMS.toStr(classId);
        }).map(function (o) { return o.class_name; })
      };
    };
    // Students of this class temporarily moved elsewhere today stay listed, marked away.
    var awayById = {};
    ctx.assignments.awayFrom(classId, today).forEach(function (r) {
      var c = LMS.findById(classes, 'class_id', r.class_id);
      awayById[r.student_id] = { student_id: r.student_id, class_id: r.class_id, class_name: c ? c.class_name : '', end_date: r.end_date };
    });
    var build = function (rels, active) {
      return rels.map(function (r) {
        var out = row(r, active);
        out.away = awayById[r.student_id] || null;
        return out;
      });
    };
    var sorter = function (a, b) { return LMS.toStr(a.name).localeCompare(LMS.toStr(b.name), 'ko'); };
    var examDates = {};
    var suspended = [];
    if (period) {
      LMS.suspendedClassIds(period).forEach(function (id) {
        var c = LMS.findById(classes, 'class_id', id);
        suspended.push({ class_id: id, class_name: c ? c.class_name : id });
      });
      activeStudents_().forEach(function (s) {
        var key = LMS.schoolGroupKey(s.school, s.grade);
        if (key && !(key in examDates)) examDates[key] = ctx.periods.schoolExamLastDay(period, key);
      });
    }
    return {
      class_name: cls.class_name,
      class_type: LMS.toStr(cls.class_type) || '정규',
      class_id: LMS.toStr(cls.class_id),
      exam_period_id: LMS.toStr(cls.exam_period_id),
      period: period ? {
        exam_period_id: period.exam_period_id,
        title: period.title,
        start_date: period.start_date,
        end_date: period.end_date,
        state: ctx.periods.state(period, today)
      } : null,
      class_start_date: LMS.toStr(cls.start_date) || (period ? period.start_date : ''),
      class_end_date: LMS.toStr(cls.end_date) || (period ? period.end_date : ''),
      suspended: suspended,
      exam_dates: examDates,
      current: build(placements.current, true).sort(sorter),
      // Booked to start later (e.g. a move dated next week): not attending yet, not past either.
      upcoming: build(placements.upcoming, false).sort(sorter),
      past: build(placements.past, false).sort(function (a, b) {
        return LMS.toStr(b.end_date || b.start_date).localeCompare(LMS.toStr(a.end_date || a.start_date));
      })
    };
  }

  // ----- School exams -----

  function activeStudents_() {
    return table('Students').filter(function (s) { return LMS.toStr(s.status) === '재원'; });
  }

  function currentClassNames_(studentId, today) {
    var classes = table('Classes');
    return ctx.assignments.attending(studentId, today).map(function (r) {
      var c = LMS.findById(classes, 'class_id', r.class_id);
      return c ? c.class_name : '';
    }).filter(Boolean);
  }

  /** An exam view (LMS.schoolExams.view) plus the given students of its school and grade. */
  function withStudents(exam, today, students) {
    var matched = students.filter(function (s) {
      return LMS.schoolGroupKey(s.school, s.grade) === LMS.toStr(exam.school_key);
    });
    return Object.assign(exam, {
      student_count: matched.length,
      students: matched.map(function (s) {
        return { student_id: s.student_id, name: s.name, classes: currentClassNames_(s.student_id, today) };
      }).sort(function (a, b) { return LMS.toStr(a.name).localeCompare(LMS.toStr(b.name), 'ko'); })
    });
  }

  /** School exams for a year/semester (optionally one type), with matched enrolled students. */
  function getSchoolExams(filter) {
    filter = filter || {};
    var today = store.today();
    var students = activeStudents_();
    return table('SchoolExams').filter(function (r) {
      if (filter.school_year && LMS.toStr(r.school_year) !== LMS.toStr(filter.school_year)) return false;
      if (filter.semester && LMS.toStr(r.semester) !== LMS.toStr(filter.semester)) return false;
      if (filter.exam_type && LMS.toStr(r.exam_type) !== LMS.toStr(filter.exam_type)) return false;
      return true;
    }).map(function (r) { return withStudents(LMS.schoolExams.view(r, today), today, students); }).sort(function (a, b) {
      var g = LMS.GRADE_OPTIONS.indexOf(a.grade) - LMS.GRADE_OPTIONS.indexOf(b.grade);
      if (g) return g;
      return LMS.toStr(a.school).localeCompare(LMS.toStr(b.school), 'ko');
    });
  }

  /** Distinct schools of enrolled students (normalized), per grade, for pickers and bulk rows. */
  function getSchoolOptions() {
    var groups = {};
    var missing = [];
    activeStudents_().forEach(function (s) {
      var key = LMS.schoolGroupKey(s.school, s.grade);
      if (!key) {
        missing.push({ student_id: s.student_id, name: s.name, grade: s.grade });
        return;
      }
      if (!groups[key]) groups[key] = { school_key: key, grade: LMS.toStr(s.grade), spellings: {}, count: 0 };
      var spelling = LMS.toStr(s.school).trim();
      groups[key].spellings[spelling] = (groups[key].spellings[spelling] || 0) + 1;
      groups[key].count += 1;
    });
    var list = Object.keys(groups).map(function (k) {
      var g = groups[k];
      // Most common spelling, preferring the longer form ("○○중학교") on ties.
      var school = Object.keys(g.spellings).sort(function (a, b) {
        return g.spellings[b] - g.spellings[a] || b.length - a.length;
      })[0];
      return { school_key: k, school: school, grade: g.grade, student_count: g.count };
    }).sort(function (a, b) {
      var gd = LMS.GRADE_OPTIONS.indexOf(a.grade) - LMS.GRADE_OPTIONS.indexOf(b.grade);
      return gd || a.school.localeCompare(b.school, 'ko');
    });
    var schools = {};
    list.forEach(function (g) { schools[g.school] = true; });
    return { groups: list, schools: Object.keys(schools).sort(function (a, b) { return a.localeCompare(b, 'ko'); }), missing_school: missing };
  }

  /** Upcoming (today..+days) exams for the given students' schools, soonest D-day first. */
  function upcomingExamsFor(studentRows, days) {
    var today = store.today();
    var keys = {};
    studentRows.forEach(function (s) {
      var k = LMS.schoolGroupKey(s.school, s.grade);
      if (k) keys[k] = true;
    });
    var rows = table('SchoolExams').filter(function (r) { return keys[LMS.toStr(r.school_key)]; });
    return LMS.schoolExams.upcoming(rows, today, days || 45).map(function (x) { return withStudents(x, today, studentRows); });
  }

  // ----- Students -----

  /**
   * What badgesFor reads, grouped by student in one pass over each table. A screen that shows badges
   * for many students builds this once; without it each student costs a scan of every table.
   */
  function badgeIndex_() {
    var today = store.today();
    var start = LMS.addDays(today, -60);
    var itemsById = {};
    table('HomeworkItems').forEach(function (it, order) {
      if (LMS.inRange(it.lesson_date, start, today)) itemsById[LMS.toStr(it.item_id)] = { row: it, order: order };
    });
    var index = { lessons: {}, checks: {}, lastCounsel: {} };
    table('Lessons').forEach(function (l) {
      var sid = LMS.toStr(l.student_id);
      (index.lessons[sid] = index.lessons[sid] || []).push(l);
    });
    table('HomeworkChecks').forEach(function (c) {
      var it = itemsById[LMS.toStr(c.item_id)];
      if (!it) return;
      var sid = LMS.toStr(c.student_id);
      (index.checks[sid] = index.checks[sid] || []).push({ item: it.row, order: it.order, check: c });
    });
    table('CounselingNotes').forEach(function (n) {
      var sid = LMS.toStr(n.student_id);
      var date = LMS.toStr(n.counsel_date);
      if (!index.lastCounsel[sid] || date > index.lastCounsel[sid]) index.lastCounsel[sid] = date;
    });
    return index;
  }

  /** Graded homework of one student per (date, class), from the checks badgeIndex_ grouped. */
  function homeworkDates_(graded) {
    var byDate = {};
    // The last check of an item wins, as when the checks were keyed by item.
    var byItem = {};
    (graded || []).forEach(function (g) { byItem[LMS.toStr(g.item.item_id)] = g; });
    Object.keys(byItem).map(function (id) { return byItem[id]; }).sort(function (a, b) { return a.order - b.order; }).forEach(function (g) {
      var it = g.item;
      var grade = LMS.homeworkGrade(g.check.status);
      if (!grade) return;
      var key = it.lesson_date + '|' + it.class_id;
      if (!byDate[key]) byDate[key] = { date: it.lesson_date, class_id: it.class_id, done: 0, total: 0 };
      byDate[key].total += 1;
      if (LMS.isHomeworkDone(grade)) byDate[key].done += 1;
    });
    return Object.keys(byDate).map(function (k) {
      var d = byDate[k];
      return { date: d.date, class_id: d.class_id, done: d.done, total: d.total, incomplete: d.done < d.total };
    });
  }

  function badgesFor(student, index) {
    index = index || badgeIndex_();
    var today = store.today();
    var start = LMS.addDays(today, -60);
    var sid = LMS.toStr(student.student_id);
    var lessons = index.lessons[sid] || [];
    return LMS.studentBadges(lessons.filter(function (l) { return LMS.inRange(l.lesson_date, start, today); }), {
      today: today,
      homeworkDates: homeworkDates_(index.checks[sid]),
      lastCounselDate: index.lastCounsel[sid] || '',
      enrollmentDate: student.enrollment_date
    });
  }

  /** 다니는 반 on the date, shaped for the student screens. */
  function activeRels_(studentId, date) {
    var classes = table('Classes');
    return ctx.assignments.attending(studentId, date).map(function (r) {
      var c = LMS.findById(classes, 'class_id', r.class_id) || {};
      var src = r.source_class_id ? LMS.findById(classes, 'class_id', r.source_class_id) : null;
      return {
        rel_id: r.id,
        class_id: r.class_id,
        class_name: c.class_name || r.class_id,
        class_type: LMS.toStr(c.class_type) || '정규',
        schedule_label: LMS.scheduleLabel(LMS.classSchedule(c)),
        assignment_type: LMS.toStr(r.assignment_type) || '정규',
        source_class_name: src ? src.class_name : '',
        start_date: r.start_date,
        end_date: r.end_date,
        removable: ctx.relRemovable ? ctx.relRemovable(r) : false
      };
    });
  }

  /** 시작 예정 반 after `date` (booked, not yet attending). */
  function upcomingRels_(studentId, date) {
    var classes = table('Classes');
    return ctx.assignments.upcoming(studentId, date).map(function (r) {
      var c = LMS.findById(classes, 'class_id', r.class_id) || {};
      return {
        rel_id: r.id, class_id: r.class_id, class_name: c.class_name || r.class_id, start_date: r.start_date,
        removable: ctx.relRemovable ? ctx.relRemovable(r) : false
      };
    });
  }

  /** Start date of the student's first regular class assignment ('' when none). */
  function firstRegularStart_(studentId) {
    var first = ctx.assignments.firstRegular(studentId);
    return first ? LMS.toStr(first.start_date) : '';
  }

  /**
   * Student list with today's classes, badges, last lesson and the next school exam.
   * filter.skip_phones: query matches names and schools only.
   */
  function getStudentList(filter) {
    filter = filter || {};
    var today = store.today();
    var q = LMS.toStr(filter.query).toLowerCase().replace(/\s+/g, '');
    var badgeIndex = badgeIndex_();
    var lessonsByStudent = badgeIndex.lessons;
    var nextExams = LMS.schoolExams.nextByKey(table('SchoolExams'), today, null);
    return table('Students').filter(function (s) {
      if (filter.status && LMS.toStr(s.status) !== filter.status) return false;
      if (filter.grade && LMS.toStr(s.grade) !== filter.grade) return false;
      if (q) {
        var hay = (LMS.toStr(s.name) + LMS.toStr(s.school) + (filter.skip_phones ? '' : LMS.toStr(s.parent_phone) + LMS.toStr(s.student_phone))).toLowerCase().replace(/\s+/g, '');
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    }).map(function (s) {
      var rels = activeRels_(s.student_id, today);
      var upcoming = upcomingRels_(s.student_id, today);
      var lessons = lessonsByStudent[LMS.toStr(s.student_id)] || [];
      var last = lessons.map(function (l) { return LMS.toStr(l.lesson_date); }).filter(function (d) { return d <= today; }).sort().pop() || '';
      var key = LMS.schoolGroupKey(s.school, s.grade);
      return {
        student_id: s.student_id,
        name: s.name,
        grade: s.grade,
        school: s.school,
        status: s.status,
        parent_phone: s.parent_phone,
        classes: rels,
        upcoming: upcoming,
        unassigned: ctx.assignments.isUnassigned(s, today),
        last_lesson_date: last,
        badges: LMS.toStr(s.status) === '재원' ? badgesFor(s, badgeIndex) : [],
        next_exam: (key && nextExams[key]) || null
      };
    }).filter(function (row) {
      if (!filter.class_id) return true;
      if (filter.class_id === '__none__') return row.unassigned;
      return row.classes.some(function (c) { return c.class_id === filter.class_id; });
    }).sort(function (a, b) {
      return LMS.toStr(a.name).localeCompare(LMS.toStr(b.name), 'ko');
    });
  }

  function monthStats_(studentId, start, end) {
    var lessons = table('Lessons').filter(function (l) {
      return LMS.toStr(l.student_id) === LMS.toStr(studentId) && LMS.inRange(l.lesson_date, start, end);
    });
    var absent = lessons.filter(function (l) { return LMS.toStr(l.attendance) === '결석'; }).length;
    var homework = homeworkStats_({ studentId: studentId, from: start, to: end });
    var scores = LMS.computeScoreStats(LMS.collectNormalizedScores(lessons));
    var assign = lessons.map(function (l) { return LMS.assignmentCode(l.assignment_completion); }).filter(Boolean);
    return {
      lesson_count: lessons.length,
      absent_count: absent,
      attendance_rate: LMS.attendanceRate(lessons),
      homework_rate: homework.rate,
      homework_average: homework.average,
      test_count: scores.count,
      test_average_display: scores.average_display,
      assignment_a_rate: pct(assign.filter(function (a) { return a === 'A'; }).length, assign.length)
    };
  }

  function getStudentOverview(studentId) {
    var s = ctx.requireStudent(studentId);
    var today = store.today();
    var monthStart = today.slice(0, 8) + '01';
    var lessons = table('Lessons').filter(function (l) {
      return LMS.toStr(l.student_id) === LMS.toStr(studentId) && l.lesson_date <= today;
    }).sort(function (a, b) { return LMS.toStr(b.lesson_date).localeCompare(LMS.toStr(a.lesson_date)); });
    var classes = table('Classes');
    var notes = lessons.filter(function (l) { return LMS.toStr(l.special_note); }).slice(0, 5).map(function (l) {
      var c = LMS.findById(classes, 'class_id', l.class_id);
      return { date: l.lesson_date, class_name: c ? c.class_name : '', note: l.special_note };
    });
    var counseling = table('CounselingNotes').filter(function (n) {
      return LMS.toStr(n.student_id) === LMS.toStr(studentId);
    }).sort(function (a, b) { return LMS.toStr(b.counsel_date).localeCompare(LMS.toStr(a.counsel_date)); });
    var tasks = table('Tasks').filter(function (t) {
      return LMS.toStr(t.student_id) === LMS.toStr(studentId) && LMS.toStr(t.status) === '예정';
    }).sort(function (a, b) { return LMS.toStr(a.due_date).localeCompare(LMS.toStr(b.due_date)); });
    var rels = activeRels_(studentId, today);
    var next = null;
    rels.forEach(function (r) {
      var c = LMS.findById(classes, 'class_id', r.class_id);
      var n = c && LMS.toStr(c.status) === '운영' ? nextMeeting(c, today) : null;
      if (n && (!next || n.date < next.date || (n.date === next.date && LMS.toStr(n.time && n.time.start) < LMS.toStr(next.time && next.time.start)))) {
        next = Object.assign({ class_name: c.class_name }, n);
      }
    });
    return {
      student: Object.assign({}, s, { first_class_start: firstRegularStart_(s.student_id) }),
      today: today,
      classes: rels,
      upcoming_classes: upcomingRels_(studentId, today),
      unassigned: ctx.assignments.isUnassigned(s, today),
      next: next,
      month: monthStats_(studentId, monthStart, today),
      badges: LMS.toStr(s.status) === '재원' ? badgesFor(s) : [],
      exams: upcomingExamsFor([s], 90),
      recent_notes: notes,
      last_lesson_date: lessons.length ? lessons[0].lesson_date : '',
      counseling: counseling.slice(0, 2),
      last_counsel_date: counseling.length ? counseling[0].counsel_date : '',
      open_tasks: tasks,
      own_textbooks: ownTextbooksView_(s, classes, lessons)
    };
  }

  /** A student's 개별 교재 for the student screen: books with their class name and last progress, and units. */
  function ownTextbooksView_(student, classes, lessons) {
    var last = LMS.lastOwnBookProgress(lessons);
    return {
      books: LMS.studentTextbooks(student).map(function (b) {
        var c = b.class_id ? LMS.findById(classes, 'class_id', b.class_id) : null;
        return Object.assign({}, b, { class_name: b.class_id ? (c ? c.class_name : '') : '', last: last[b.book_id] || null });
      }),
      units: LMS.studentCurriculum(student),
      class_books_too: LMS.studentBooksWithClass(student) ? 'Y' : ''
    };
  }

  /** One month of the student's scheduled days, records and makeups for the attendance calendar. */
  function getStudentAttendanceMonth(studentId, yearMonth) {
    ctx.requireStudent(studentId);
    if (!/^\d{4}-\d{2}$/.test(LMS.toStr(yearMonth))) throw new Error('월 형식이 올바르지 않습니다.');
    var range = LMS.monthRange(Number(yearMonth.slice(0, 4)), Number(yearMonth.slice(5, 7)));
    var today = store.today();
    var classes = table('Classes');
    var periods = ctx.examPeriods();
    var lessons = table('Lessons').filter(function (l) {
      return LMS.toStr(l.student_id) === LMS.toStr(studentId) && LMS.inRange(l.lesson_date, range.start, range.end);
    });
    var makeups = table('MakeupSessions').filter(function (m) {
      if (LMS.toStr(m.status) === '취소' || !LMS.inRange(m.makeup_date, range.start, range.end)) return false;
      if (LMS.toStr(m.student_id) === LMS.toStr(studentId)) return true;
      return LMS.toStr(m.kind) === '반' && ctx.assignments.inClassOn(studentId, m.class_id, m.makeup_date);
    });
    var counts = { present: 0, absent: 0, makeup: 0, missing: 0, scheduled: 0 };
    var days = LMS.datesInRange(range.start, range.end).map(function (date) {
      var slots = [];
      ctx.assignments.attending(studentId, date).forEach(function (r) {
        var c = LMS.findById(classes, 'class_id', r.class_id);
        if (!c || !LMS.classMeetsOnDate(c, date, periods)) return;
        slots.push({ class_id: c.class_id, class_name: c.class_name, time: LMS.classTimeOn(c, date) });
      });
      var dayLessons = lessons.filter(function (l) { return l.lesson_date === date; });
      var entries = dayLessons.map(function (l) {
        var c = LMS.findById(classes, 'class_id', l.class_id);
        return {
          kind: LMS.toStr(l.attendance) === '결석' ? 'absent' : 'present',
          lesson_id: l.lesson_id,
          class_id: l.class_id,
          class_name: c ? c.class_name : '',
          special_note: l.special_note,
          test: LMS.toStr(l.test_status) === '실시' ? LMS.formatScoreDisplay(l.test_status, l.test_score, l.test_max_score) : '',
          test_scope: LMS.toStr(l.test_scope),
          assignment: LMS.assignmentCode(l.assignment_completion),
          concentration: l.concentration
        };
      });
      slots.forEach(function (slot) {
        if (dayLessons.some(function (l) { return LMS.toStr(l.class_id) === slot.class_id; })) return;
        entries.push({ kind: date > today ? 'scheduled' : 'missing', class_id: slot.class_id, class_name: slot.class_name, time: slot.time });
      });
      makeups.filter(function (m) { return m.makeup_date === date; }).forEach(function (m) {
        var c = LMS.findById(classes, 'class_id', m.class_id);
        entries.push({ kind: 'makeup', makeup_id: m.makeup_id, class_name: c ? c.class_name : '', title: m.title, time: { start: m.start_time, end: m.end_time }, status: m.status });
      });
      entries.forEach(function (e) {
        if (e.kind === 'present') counts.present += 1;
        else if (e.kind === 'absent') counts.absent += 1;
        else if (e.kind === 'makeup') counts.makeup += 1;
        else if (e.kind === 'missing') counts.missing += 1;
        else counts.scheduled += 1;
      });
      return { date: date, weekday: LMS.weekdayName(date), entries: entries };
    });
    return {
      month: yearMonth,
      today: today,
      days: days,
      counts: counts,
      attendance_rate: pct(counts.present, counts.present + counts.absent)
    };
  }

  /** Homework items given on each lesson date with this student's completion. */
  function getStudentHomework(studentId, range) {
    ctx.requireStudent(studentId);
    range = range || {};
    var today = store.today();
    var end = LMS.toStr(range.end) || today;
    var start = LMS.toStr(range.start) || LMS.addDays(end, -42);
    var classes = table('Classes');
    var checks = {};
    table('HomeworkChecks').forEach(function (c) {
      if (LMS.toStr(c.student_id) === LMS.toStr(studentId)) checks[LMS.toStr(c.item_id)] = c;
    });
    var replaceFlags = {};
    table('Lessons').forEach(function (row) {
      if (LMS.toStr(row.student_id) !== LMS.toStr(studentId)) return;
      if (!LMS.inRange(row.lesson_date, start, end)) return;
      replaceFlags[LMS.toStr(row.lesson_date) + '|' + LMS.toStr(row.class_id)] =
        LMS.normalizeHomeworkReplaceClass(row.homework_replace_class);
    });
    var groups = {};
    var itemsByKey = {};
    table('HomeworkItems').forEach(function (it) {
      if (!LMS.inRange(it.lesson_date, start, end)) return;
      var owner = LMS.toStr(it.student_id);
      if (owner && owner !== LMS.toStr(studentId)) return;
      var member = ctx.assignments.inClassOn(studentId, it.class_id, it.lesson_date);
      if (!member && !checks[LMS.toStr(it.item_id)]) return;
      var key = it.lesson_date + '|' + it.class_id;
      if (!itemsByKey[key]) itemsByKey[key] = [];
      itemsByKey[key].push(it);
    });
    Object.keys(itemsByKey).forEach(function (key) {
      var list = itemsByKey[key];
      var date = list[0].lesson_date;
      var classId = list[0].class_id;
      var replace = replaceFlags[key] || '';
      var effective = LMS.homeworkItemsForStudent(list, studentId, replace);
      if (!effective.length) return;
      var c = LMS.findById(classes, 'class_id', classId);
      groups[key] = {
        date: date,
        class_id: classId,
        class_name: c ? c.class_name : '',
        check_date: c ? ctx.checkingLessonDate(c, date) : '',
        homework_replace_class: replace,
        items: effective.map(function (it) {
          var check = checks[LMS.toStr(it.item_id)];
          var status = check ? (LMS.homeworkGrade(check.status) || (LMS.isAbsentMark(check.status) ? LMS.ABSENT_LABEL : '미확인')) : '미확인';
          return {
            item_id: LMS.toStr(it.item_id),
            book_id: LMS.toStr(it.book_id),
            title: it.title,
            sort_order: Number(it.sort_order || 0),
            scope: LMS.isClassHomeworkItem(it) ? 'class' : 'student',
            status: status,
            tone: LMS.homeworkGradeTone(status)
          };
        })
      };
      groups[key].items.sort(function (a, b) { return a.sort_order - b.sort_order; });
    });
    var rows = Object.keys(groups).map(function (k) { return groups[k]; })
      .sort(function (a, b) { return LMS.toStr(b.date).localeCompare(LMS.toStr(a.date)); });
    var missing = [];
    rows.forEach(function (r) {
      r.items.forEach(function (it) {
        if (LMS.homeworkGrade(it.status) && !LMS.isHomeworkDone(it.status)) {
          missing.push({ date: r.date, class_name: r.class_name, title: it.title });
        }
      });
    });
    var homework = homeworkStats_({ studentId: studentId, from: start, to: end });
    return {
      start: start, end: end, rows: rows, rate: homework.rate, average: homework.average,
      checked: homework.checked, missing: missing
    };
  }

  /** Tests the student took with the class average of the same day. */
  function getStudentGrades(studentId, range) {
    ctx.requireStudent(studentId);
    range = range || {};
    var today = store.today();
    var end = LMS.toStr(range.end) || today;
    var start = LMS.toStr(range.start) || LMS.addDays(end, -183);
    var all = table('Lessons');
    var classes = table('Classes');
    var rows = all.filter(function (l) {
      return LMS.toStr(l.student_id) === LMS.toStr(studentId) && LMS.inRange(l.lesson_date, start, end) &&
        LMS.toStr(l.test_status) === '실시';
    }).sort(function (a, b) { return LMS.toStr(a.lesson_date).localeCompare(LMS.toStr(b.lesson_date)); }).map(function (l) {
      var same = all.filter(function (o) {
        return o.lesson_date === l.lesson_date && LMS.toStr(o.class_id) === LMS.toStr(l.class_id) && LMS.toStr(o.test_status) === '실시';
      });
      var session = ctx.getClassSession(l.lesson_date, l.class_id);
      var paper = LMS.lessonTestPaper(l, session);
      // Rank, taken and the raw average are among the same paper; the 100-point average spans the whole class.
      var samePaper = same.filter(function (o) { return LMS.lessonTestPaper(o, session).key === paper.key; });
      var classScores = samePaper.map(function (o) { return LMS.toNum(o.test_score); }).filter(function (n) { return n !== null; });
      var normalized = same.map(function (o) {
        return LMS.normalizedScore(o.test_score, o.test_max_score);
      }).filter(function (n) { return n !== null; });
      var c = LMS.findById(classes, 'class_id', l.class_id);
      var score = LMS.toNum(l.test_score);
      var maxScore = LMS.toNum(l.test_max_score);
      var avg = LMS.averageOf(classScores);
      return {
        date: l.lesson_date,
        class_id: l.class_id,
        class_name: c ? c.class_name : '',
        title: paper.title,
        scope: LMS.toStr(session.test_scope) || LMS.toStr(l.test_scope),
        own_paper: paper.own,
        difficulty: paper.difficulty,
        score: score,
        max_score: maxScore,
        normalized: LMS.normalizedScore(score, maxScore),
        class_average: avg,
        score_100: LMS.normalizedScore(score, maxScore),
        class_average_100: LMS.averageOf(normalized),
        rank: score === null ? null : classScores.filter(function (n) { return n > score; }).length + 1,
        taken: classScores.length
      };
    });
    var stats = LMS.computeScoreStats(rows.map(function (r) { return r.normalized; }).filter(function (n) { return n !== null; }));
    return { start: start, end: end, rows: rows.reverse(), stats: stats };
  }

  /** Monthly reports and recent lessons (for daily reports) of a student. */
  function getStudentReports(studentId) {
    ctx.requireStudent(studentId);
    var classes = table('Classes');
    var monthly = table('MonthlyReports').filter(function (r) {
      return LMS.toStr(r.student_id) === LMS.toStr(studentId);
    }).sort(function (a, b) {
      return (Number(b.year) * 100 + Number(b.month)) - (Number(a.year) * 100 + Number(a.month));
    });
    var lessons = table('Lessons').filter(function (l) {
      return LMS.toStr(l.student_id) === LMS.toStr(studentId);
    }).sort(function (a, b) { return LMS.toStr(b.lesson_date).localeCompare(LMS.toStr(a.lesson_date)); }).slice(0, 20)
      .map(function (l) {
        var c = LMS.findById(classes, 'class_id', l.class_id);
        return { lesson_id: l.lesson_id, date: l.lesson_date, class_name: c ? c.class_name : '', attendance: l.attendance };
      });
    return { monthly: monthly, lessons: lessons };
  }

  // ----- Home calendar -----

  var CALENDAR_MAX_DAYS = 42;
  var CALENDAR_RANK = { exam: 0, class: 1, makeup: 1, task: 2 };

  /**
   * Everything the home calendar draws for start..end (inclusive, at most 42 days): class and makeup
   * sessions, open and done tasks, and the school exams of enrolled students, one event per day.
   * Each event: type (class|makeup|task|exam), date, start_time, title, plus the ids a screen links with.
   * An exam day also carries day_label ('2일차' of a multi-day exam) and d_day_label/d_day_tone from
   * LMS.schoolExams.dayView: the D-day only on its own date, nothing stale on past or later days.
   */
  function getCalendarView(start, end) {
    start = LMS.toStr(start);
    end = LMS.toStr(end);
    if (!LMS.isIsoDate(start) || !LMS.isIsoDate(end)) throw new Error('날짜 형식이 올바르지 않습니다.');
    if (start > end) throw new Error('시작일이 종료일보다 뒤입니다.');
    if (LMS.daysBetween(start, end) + 1 > CALENDAR_MAX_DAYS) throw new Error('한 번에 ' + CALENDAR_MAX_DAYS + '일까지만 볼 수 있습니다.');
    var today = store.today();
    var events = [];

    ctx.getCalendar(start, end).events.forEach(function (ev) {
      var isMakeup = ev.event_type === '반보강' || ev.event_type === '개인보강';
      events.push({
        type: isMakeup ? 'makeup' : 'class',
        sub: ev.event_type,
        date: ev.date,
        start_time: LMS.toStr(ev.start_time),
        end_time: LMS.toStr(ev.end_time),
        title: LMS.toStr(ev.title),
        class_id: LMS.toStr(ev.class_id),
        student_id: LMS.toStr(ev.student_id),
        makeup_id: LMS.toStr(ev.makeup_id)
      });
    });

    var students = table('Students');
    var classes = table('Classes');
    table('Tasks').forEach(function (row) {
      if (LMS.toStr(row.status) === '취소' || !LMS.inRange(row.due_date, start, end)) return;
      var t = LMS.taskItem(row, students, classes, today);
      events.push({
        type: 'task',
        sub: t.kind,
        date: t.due_date,
        start_time: '',
        end_time: '',
        title: LMS.toStr(t.title),
        status: t.status,
        done: t.status === '완료',
        task_id: t.task_id,
        class_id: t.class_id,
        student_id: t.student_id
      });
    });

    var active = activeStudents_();
    var keys = {};
    active.forEach(function (s) {
      var k = LMS.schoolGroupKey(s.school, s.grade);
      if (k) keys[k] = true;
    });
    table('SchoolExams').forEach(function (row) {
      if (!row.exam_date || !keys[LMS.toStr(row.school_key)]) return;
      var exam = LMS.schoolExams.view(row, today);
      if (exam.exam_end_date < start || exam.exam_date > end) return;
      var from = exam.exam_date > start ? exam.exam_date : start;
      var to = exam.exam_end_date < end ? exam.exam_end_date : end;
      var count = active.filter(function (s) {
        return LMS.schoolGroupKey(s.school, s.grade) === LMS.toStr(exam.school_key);
      }).length;
      LMS.datesInRange(from, to).forEach(function (d) {
        var day = LMS.schoolExams.dayView(exam, today, d);
        events.push({
          type: 'exam',
          sub: exam.exam_type,
          date: d,
          start_time: '',
          end_time: '',
          title: [LMS.toStr(exam.school), LMS.toStr(exam.grade), exam.label].filter(Boolean).join(' '),
          school_exam_id: LMS.toStr(exam.school_exam_id),
          day_label: day.day_label,
          d_day_label: day.d_day_label,
          d_day_tone: day.d_day_tone,
          is_math_day: !!exam.math_exam_date && exam.math_exam_date === d,
          student_count: count
        });
      });
    });

    events.sort(function (a, b) {
      return LMS.toStr(a.date).localeCompare(LMS.toStr(b.date)) ||
        CALENDAR_RANK[a.type] - CALENDAR_RANK[b.type] ||
        LMS.toStr(a.start_time).localeCompare(LMS.toStr(b.start_time)) ||
        LMS.toStr(a.title).localeCompare(LMS.toStr(b.title), 'ko');
    });
    return { start: start, end: end, events: events };
  }

  // ----- Today board -----

  /** Everything the today screen shows above the lesson editor, for one date. */
  function getTodayBoard(date) {
    var today = store.today();
    date = LMS.toStr(date) || today;
    if (!LMS.isIsoDate(date)) throw new Error('날짜 형식이 올바르지 않습니다.');
    var periods = ctx.examPeriods();
    var teaching = ctx.getTodayTeachingTasks(date);
    var suspended = ctx.periods.suspendedOn(date);
    var cancelled = table('Classes').filter(function (c) {
      return LMS.toStr(c.status) === '운영' && LMS.classTimeOn(c, date) && LMS.classCancellationOn(c, date);
    }).map(function (c) {
      var time = LMS.classTimeOn(c, date);
      return {
        class_id: c.class_id, class_name: c.class_name, start_time: time.start, end_time: time.end,
        reason: LMS.toStr(LMS.classCancellationOn(c, date).reason)
      };
    });
    var agenda = ctx.getDayAgenda(date);
    var active = activeStudents_();
    var flagged = [];
    if (date === today) {
      var badgeIndex = badgeIndex_();
      active.forEach(function (s) {
        var b = badgesFor(s, badgeIndex).filter(function (x) { return x.tone !== 'muted'; });
        if (b.length) flagged.push({ student_id: s.student_id, name: s.name, badges: b });
      });
    }
    var week = LMS.weekRange(date);
    var makeups = table('MakeupSessions').filter(function (m) {
      return LMS.toStr(m.status) !== '취소' && LMS.inRange(m.makeup_date, week.start, week.end);
    });
    var classes = table('Classes');
    var taskCounts = ctx.getTaskCounts(week.start, week.end);
    var weekDays = LMS.datesInRange(week.start, week.end).map(function (d) {
      return {
        date: d,
        weekday: LMS.weekdayName(d),
        class_count: classes.filter(function (c) { return LMS.classMeetsOnDate(c, d, periods); }).length,
        makeup_count: makeups.filter(function (m) { return m.makeup_date === d; }).length,
        task_count: taskCounts[d] || 0
      };
    });
    var hw = ctx.getWeeklyHomeworkDashboard(date);
    return {
      date: date,
      today: today,
      classes: teaching.regular_classes.sort(function (a, b) {
        return LMS.toStr(a.start_time).localeCompare(LMS.toStr(b.start_time));
      }),
      suspended: suspended,
      cancelled: cancelled,
      makeups: teaching.makeup_sessions,
      tasks: agenda.items,
      overdue_tasks: date !== today ? [] : table('Tasks').filter(function (t) {
        return LMS.isTaskOverdue(t, today);
      }).sort(function (a, b) { return LMS.toStr(a.due_date).localeCompare(LMS.toStr(b.due_date)); }).map(function (t) {
        return LMS.taskItem(t, table('Students'), classes, today);
      }),
      exams_soon: date === today ? upcomingExamsFor(active, 7) : [],
      unassigned_count: date === today ? active.filter(function (s) { return ctx.assignments.isUnassigned(s, today); }).length : 0,
      flagged: flagged.sort(function (a, b) { return LMS.toStr(a.name).localeCompare(LMS.toStr(b.name), 'ko'); }),
      week: weekDays,
      weekly_homework: {
        week_label: hw.week_label,
        classes: hw.classes.map(function (c) {
          return {
            class_id: c.class_id,
            class_name: c.class_name,
            incomplete_slot_count: c.incomplete_slot_count,
            slots: c.slots.map(function (sl) {
              return {
                check_date: sl.check_date,
                assigned_date: sl.assigned_date,
                item_count: sl.completion.item_count,
                students_incomplete: sl.completion.students_incomplete
              };
            })
          };
        })
      }
    };
  }

  // ----- Exam-prep periods -----

  function getExamPeriods() {
    var today = store.today();
    return table('ExamPeriods').map(function (p) {
      var classes = ctx.periods.classes(p.exam_period_id);
      var students = {};
      ctx.assignments.tempPlacements(classes.map(function (c) { return c.class_id; })).forEach(function (r) {
        students[r.student_id] = true;
      });
      return Object.assign({}, p, {
        state: ctx.periods.state(p, today),
        class_count: classes.length,
        student_count: Object.keys(students).length,
        suspended_count: LMS.suspendedClassIds(p).length
      });
    }).sort(function (a, b) { return LMS.toStr(b.start_date).localeCompare(LMS.toStr(a.start_date)); });
  }

  /** Planning material for a period: unplaced active students and the exam-prep classes already in it. */
  function proposeExamGroups(periodId) {
    var period = ctx.periods.requirePeriod(periodId);
    var classes = table('Classes');
    var existing = ctx.periods.classes(periodId);
    var placed = {};
    ctx.assignments.tempPlacements(existing.map(function (c) { return c.class_id; })).forEach(function (r) { placed[r.student_id] = true; });
    var sourceUse = {};
    var examDates = {};
    var gradeRank = function (g) {
      var i = LMS.GRADE_OPTIONS.indexOf(LMS.toStr(g));
      return i < 0 ? LMS.GRADE_OPTIONS.length : i;
    };
    var students = activeStudents_().filter(function (s) { return !placed[s.student_id]; }).map(function (s) {
      var sources = ctx.assignments.regularClassIdsDuring(s.student_id, period.start_date, period.end_date);
      sources.forEach(function (id) { sourceUse[id] = true; });
      var src = sources.length ? LMS.findById(classes, 'class_id', sources[0]) : null;
      var key = LMS.schoolGroupKey(s.school, s.grade);
      if (key && !(key in examDates)) examDates[key] = ctx.periods.schoolExamLastDay(period, key);
      return {
        student_id: s.student_id, name: s.name, school: s.school, grade: s.grade,
        source_class_id: sources[0] || '', source_class_name: src ? src.class_name : '',
        exam_date: key ? examDates[key] : ''
      };
    }).sort(function (a, b) {
      return gradeRank(a.grade) - gradeRank(b.grade) || LMS.toStr(a.name).localeCompare(LMS.toStr(b.name), 'ko');
    });
    return {
      period: period,
      students: students,
      existing_classes: existing.map(function (c) {
        var schedule = LMS.classSchedule(c);
        return { class_id: c.class_id, class_name: c.class_name, schedule: schedule, schedule_label: LMS.scheduleLabel(schedule), status: c.status };
      }),
      regular_classes: classes.filter(function (c) {
        return LMS.toStr(c.status) === '운영' && (LMS.toStr(c.class_type) || '정규') === '정규';
      }).map(function (c) {
        return { class_id: c.class_id, class_name: c.class_name, schedule_label: LMS.scheduleLabel(LMS.classSchedule(c)), suggested: !!sourceUse[c.class_id] };
      }),
      suspended_class_ids: LMS.suspendedClassIds(period)
    };
  }

  function getExamPeriodDetail(periodId) {
    var period = ctx.periods.requirePeriod(periodId);
    var today = store.today();
    var students = table('Students');
    var classes = table('Classes');
    var lessons = table('Lessons');
    var nameOf = function (sid) {
      var st = LMS.findById(students, 'student_id', sid);
      return (st && st.name) || sid;
    };
    var temp = ctx.periods.classes(periodId).map(function (c) {
      var members = ctx.assignments.tempPlacements([c.class_id]).map(function (r) {
        var st = LMS.findById(students, 'student_id', r.student_id) || {};
        var src = LMS.findById(classes, 'class_id', r.source_class_id);
        return {
          rel_id: r.id, student_id: r.student_id, name: st.name || r.student_id, school: st.school || '',
          source_class_id: r.source_class_id, source_class_name: src ? src.class_name : '',
          start_date: r.start_date, end_date: r.end_date,
          state: today < r.start_date ? '예정' : today > r.end_date ? '복귀' : '수업 중',
          has_lessons: lessons.some(function (l) { return l.class_id === c.class_id && l.student_id === r.student_id; })
        };
      }).sort(function (a, b) { return LMS.toStr(a.name).localeCompare(LMS.toStr(b.name), 'ko'); });
      return {
        class_id: c.class_id, class_name: c.class_name, status: c.status, teacher: c.teacher,
        target_school: c.target_school, target_grade: c.target_grade,
        schedule: LMS.classSchedule(c), schedule_label: LMS.scheduleLabel(LMS.classSchedule(c)),
        lesson_days: Object.keys(lessons.filter(function (l) { return l.class_id === c.class_id; }).reduce(function (m, l) { m[l.lesson_date] = 1; return m; }, {})).length,
        students: members
      };
    });
    var placed = {};
    temp.forEach(function (c) { c.students.forEach(function (m) { placed[m.student_id] = true; }); });
    var suspended = LMS.suspendedClassIds(period).map(function (id) {
      var c = LMS.findById(classes, 'class_id', id) || { class_name: id };
      var left = ctx.assignments.recordTargets(id, period.start_date).students.filter(function (s) {
        return !placed[s.student_id];
      }).map(function (s) { return { student_id: s.student_id, name: s.name }; });
      var returns = ctx.periods.returns(period, id).map(function (r) {
        return { date: r.date, names: r.student_ids.map(nameOf).sort(function (a, b) { return a.localeCompare(b, 'ko'); }) };
      });
      return {
        class_id: id, class_name: c.class_name,
        last_suspended: ctx.periods.lastSuspendedDay(period, id), resume_date: ctx.periods.resumeDate(period, id),
        ranges: LMS.classSuspendedRanges(period, id), manual: !!LMS.classSuspensionWindows(period, id),
        returns: returns, unplaced: left
      };
    });
    return {
      period: Object.assign({}, period, { state: ctx.periods.state(period, today) }),
      today: today,
      classes: temp,
      suspended: suspended,
      unplaced_count: suspended.reduce(function (n, s) { return n + s.unplaced.length; }, 0),
      has_lessons: temp.some(function (c) { return c.lesson_days > 0; })
    };
  }

  // ----- Reports -----

  /**
   * Monthly report status for a class (members during the month, plus anyone recorded in it)
   * or, without classId, every enrolled student.
   */
  function getMonthlyReportBoard(classId, year, month) {
    var y = Number(year);
    var m = Number(month);
    if (!y || !m) throw new Error('연도와 월을 올바르게 입력해 주세요.');
    var range = LMS.monthRange(y, m);
    var students = table('Students');
    var ids = {};
    if (classId) {
      ctx.requireClass(classId);
      ctx.assignments.membersDuring(classId, range.start, range.end).forEach(function (id) { ids[id] = true; });
      table('Lessons').forEach(function (l) {
        if (LMS.toStr(l.class_id) === LMS.toStr(classId) && LMS.inRange(l.lesson_date, range.start, range.end)) ids[l.student_id] = true;
      });
    } else {
      students.forEach(function (s) { if (LMS.toStr(s.status) === '재원') ids[s.student_id] = true; });
    }
    var reports = {};
    table('MonthlyReports').forEach(function (r) {
      if (Number(r.year) === y && Number(r.month) === m) reports[r.student_id] = r;
    });
    var lessonCount = {};
    table('Lessons').forEach(function (l) {
      if (ids[l.student_id] && LMS.inRange(l.lesson_date, range.start, range.end)) lessonCount[l.student_id] = (lessonCount[l.student_id] || 0) + 1;
    });
    var rows = Object.keys(ids).map(function (sid) {
      var s = LMS.findById(students, 'student_id', sid) || { name: sid };
      var r = reports[sid];
      return {
        student_id: sid,
        name: s.name,
        grade: s.grade,
        student_status: s.status,
        lesson_count: lessonCount[sid] || 0,
        status: r ? (LMS.toStr(r.status) || '임시') : '미작성',
        monthly_report_id: r ? r.monthly_report_id : '',
        updated_at: r ? r.updated_at : '',
        preview: r ? LMS.toStr(r.report_text).slice(0, 80) : ''
      };
    }).sort(function (a, b) { return LMS.toStr(a.name).localeCompare(LMS.toStr(b.name), 'ko'); });
    var count = function (st) { return rows.filter(function (r) { return r.status === st; }).length; };
    return { year: y, month: m, class_id: classId || '', rows: rows, counts: { none: count('미작성'), draft: count('임시'), final: count('확정') } };
  }

  /** Daily reports of a class/date plus the roster students who have no record that day. */
  function getDailyReportBoard(date, classId) {
    if (!LMS.isIsoDate(date)) throw new Error('날짜 형식이 올바르지 않습니다.');
    var cls = ctx.requireClass(classId);
    var reports = ctx.generateDailyReports(date, classId);
    var recorded = {};
    reports.reports.forEach(function (r) { recorded[r.student_id] = true; });
    var missing = ctx.assignments.recordTargets(classId, date).students.filter(function (s) {
      return !recorded[s.student_id];
    }).map(function (s) { return { student_id: s.student_id, name: s.name }; });
    return {
      date: date,
      class: { class_id: cls.class_id, class_name: cls.class_name },
      meets: LMS.classMeetsOnDate(cls, date, ctx.examPeriods()),
      reports: reports.reports,
      class_test_average: reports.class_test_average,
      missing: missing
    };
  }

  /** Classes that met or have lesson records on a date, whatever their status now. */
  function getDailyReportClasses(date) {
    if (!LMS.isIsoDate(date)) throw new Error('날짜 형식이 올바르지 않습니다.');
    var periods = ctx.examPeriods();
    var ids = {};
    table('Classes').forEach(function (c) {
      if (LMS.classMeetsOnDate(c, date, periods)) ids[c.class_id] = true;
    });
    table('Lessons').forEach(function (l) {
      if (LMS.toStr(l.lesson_date) === date) ids[l.class_id] = true;
    });
    return { date: date, class_ids: Object.keys(ids) };
  }

  function studentBadges(student) {
    return LMS.toStr(student.status) === '재원' ? badgesFor(student) : [];
  }

  /** studentBadges for a list of students, reading the tables once: { student_id: badges }. */
  function studentBadgesOf(students) {
    var index = badgeIndex_();
    var out = {};
    (students || []).forEach(function (s) {
      out[LMS.toStr(s.student_id)] = LMS.toStr(s.status) === '재원' ? badgesFor(s, index) : [];
    });
    return out;
  }

  // Public bag surface vs server-only helpers (not spread onto createService).
  return {
    api: {
      getMonthlyReportBoard: getMonthlyReportBoard,
      getDailyReportBoard: getDailyReportBoard,
      getDailyReportClasses: getDailyReportClasses,
      getExamPeriods: getExamPeriods,
      getExamPeriodDetail: getExamPeriodDetail,
      proposeExamGroups: proposeExamGroups,
      getTodayBoard: getTodayBoard,
      getCalendarView: getCalendarView,
      getStudentList: getStudentList,
      getStudentOverview: getStudentOverview,
      getStudentAttendanceMonth: getStudentAttendanceMonth,
      getStudentHomework: getStudentHomework,
      getStudentGrades: getStudentGrades,
      getStudentReports: getStudentReports,
      getSchoolExams: getSchoolExams,
      getSchoolOptions: getSchoolOptions,
      getClassList: getClassList,
      getClassOverview: getClassOverview,
      getClassProgressLog: getClassProgressLog,
      getClassHomeworkLog: getClassHomeworkLog,
      getClassTests: getClassTests,
      getClassTestDetail: getClassTestDetail,
      getClassTrend: getClassTrend,
      getClassMembers: getClassMembers
    },
    studentBadges: studentBadges,
    studentBadgesOf: studentBadgesOf,
    homeworkStats_: homeworkStats_
  };
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = LMS;
}
