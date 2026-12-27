/**
 * Homework items, checks, and weekly dashboard.
 * Owns HomeworkItems / HomeworkChecks writes and lesson-date helpers used by ClassDay/Views.
 * Session copy locality stays in 03_Sessions.js; this module only calls sessionSync.
 * Server-only: reads tables.
 */
var LMS = (typeof LMS !== 'undefined') ? LMS : {};
if (typeof module !== 'undefined' && module.exports && typeof require === 'function') {
  LMS = require('./00_Core.js');
}

/**
 * ctx: table, saveTable, now, nextIds, requireClass, requireStudent,
 * sessionSync, getLessons, examPeriods_, assignments, today().
 * Callers run commands inside the service transaction.
 */
LMS.createHomework = function (ctx) {
  var table = ctx.table;
  var saveTable = ctx.saveTable;
  var sessionSync = ctx.sessionSync;

  function legacyHomeworkItems_(date, classId) {
    // The text most student rows carry, so one student's diverging row never becomes the class homework.
    var text = LMS.modeValue(ctx.getLessons(date, classId).map(function (l) { return LMS.toStr(l.homework); }));
    if (!text) {
      var cls = LMS.findById(table('Classes'), 'class_id', classId);
      if (cls) text = LMS.toStr(cls.class_homework);
    }
    return LMS.splitHomeworkLines(text).map(function (title, idx) {
      return {
        item_id: '',
        lesson_date: LMS.toStr(date),
        class_id: LMS.toStr(classId),
        title: title,
        sort_order: idx,
        student_id: '',
        legacy: true
      };
    });
  }

  function enrichHomeworkItem_(it) {
    var studentId = LMS.toStr(it.student_id);
    return Object.assign(LMS.homeworkItemBook(it), {
      item_id: it.item_id,
      lesson_date: it.lesson_date,
      class_id: it.class_id,
      title: it.title,
      sort_order: it.sort_order,
      student_id: studentId,
      scope: studentId ? 'student' : 'class',
      legacy: !!it.legacy
    });
  }

  /**
   * LMS.toStr(value) === want, for an already trimmed `want`. A string as long as `want` is compared
   * as it is (trimming could only make it shorter), which is every row in the scans below.
   */
  function is_(value, want) {
    return typeof value === 'string' && value.length === want.length ? value === want : LMS.toStr(value) === want;
  }

  function homeworkReplaceOn_(date, classId, studentId) {
    var d = LMS.toStr(date);
    var c = LMS.toStr(classId);
    var s = LMS.toStr(studentId);
    var lessons = table('Lessons');
    // Called per student and day by the homework dashboards, over every lesson row.
    for (var i = 0; i < lessons.length; i++) {
      var row = lessons[i];
      if (is_(row.lesson_date, d) && is_(row.class_id, c) && is_(row.student_id, s)) return row.homework_replace_class;
    }
    return '';
  }

  function setHomeworkReplaceOn_(date, classId, studentId, replaceClass) {
    var lessons = table('Lessons');
    var ts = ctx.now();
    var found = false;
    var next = LMS.normalizeHomeworkReplaceClass(replaceClass);
    lessons.forEach(function (row) {
      if (LMS.toStr(row.lesson_date) !== LMS.toStr(date)) return;
      if (LMS.toStr(row.class_id) !== LMS.toStr(classId)) return;
      if (LMS.toStr(row.student_id) !== LMS.toStr(studentId)) return;
      found = true;
      if (LMS.toStr(row.homework_replace_class) === next) return;
      row.homework_replace_class = next;
      row.updated_at = ts;
    });
    if (found) saveTable('Lessons', lessons);
    return next;
  }

  function getSessionHomework(date, classId) {
    ctx.requireClass(classId);
    if (!LMS.isIsoDate(LMS.toStr(date))) {
      throw new Error('수업 날짜가 올바르지 않습니다.');
    }
    var items = sessionSync.homeworkItems(date, classId);
    var fromLegacy = false;
    if (!items.length) {
      items = legacyHomeworkItems_(date, classId);
      fromLegacy = !!items.length;
    }
    var checks = table('HomeworkChecks');
    var itemIds = items.map(function (it) { return it.item_id; }).filter(Boolean);
    var enrichedItems = items.map(enrichHomeworkItem_);
    return {
      lesson_date: LMS.toStr(date),
      class_id: LMS.toStr(classId),
      items: enrichedItems,
      class_items: enrichedItems.filter(function (it) { return it.scope === 'class'; }),
      from_legacy: fromLegacy,
      checks: checks.filter(function (c) {
        return itemIds.indexOf(LMS.toStr(c.item_id)) !== -1;
      })
    };
  }

  /**
   * Upsert checklist rows for one owner (class-shared when studentId is empty). Leaves other
   * owners' rows on the same date alone so personal homework survives a class-list edit.
   * lines: resolveItems output; which stored row each one keeps is LMS.matchHomeworkRows.
   */
  function replaceHomeworkItems_(date, classId, studentId, lines) {
    studentId = LMS.toStr(studentId);
    var rows = table('HomeworkItems');
    var others = rows.filter(function (row) {
      if (LMS.toStr(row.lesson_date) !== date || LMS.toStr(row.class_id) !== classId) return true;
      return LMS.toStr(row.student_id) !== studentId;
    });
    var existing = rows.filter(function (row) { return others.indexOf(row) === -1; });
    var match = LMS.matchHomeworkRows(existing, lines);
    var createCount = match.rows.filter(function (row) { return !row; }).length;

    var existingIds = existing.map(function (row) { return LMS.toStr(row.item_id); });
    var oldChecks = table('HomeworkChecks').filter(function (c) { return existingIds.indexOf(LMS.toStr(c.item_id)) !== -1; });
    var removedIds = match.removed.map(function (row) { return LMS.toStr(row.item_id); });
    if (removedIds.length) {
      var checks = table('HomeworkChecks').filter(function (c) {
        return removedIds.indexOf(LMS.toStr(c.item_id)) === -1;
      });
      saveTable('HomeworkChecks', checks);
    }

    var ts = ctx.now();
    var newIds = createCount ? ctx.nextIds('HWI', createCount) : [];
    var idPos = 0;
    var saved = lines.map(function (line, idx) {
      var row = match.rows[idx];
      return {
        item_id: row ? row.item_id : newIds[idPos++],
        lesson_date: date,
        class_id: classId,
        title: line.title,
        sort_order: idx,
        student_id: studentId,
        created_at: (row && row.created_at) || ts,
        updated_at: ts,
        book_id: line.book_id,
        book_name: line.book_name,
        text: line.text
      };
    });
    saveTable('HomeworkItems', others.concat(saved));
    sessionSync.afterHomeworkChanged(date, classId);
    regradeCheckedLesson_(date, classId, existing, oldChecks);
    markAbsentOnNewItems_(date, classId);
    return saved;
  }

  /** Sent homework lines of a day with their textbook and title settled (LMS.resolveHomeworkItems). */
  function resolveItems(date, classId, list, studentId) {
    var owner = LMS.toStr(studentId);
    // Lines keep a textbook only from items they could share it with: the owner's own, then the class's.
    var all = sessionSync.homeworkItems(date, classId);
    var own = all.filter(function (it) { return LMS.toStr(it.student_id) === owner; });
    var shared = owner ? all.filter(LMS.isClassHomeworkItem) : [];
    return LMS.resolveHomeworkItems(list, LMS.homeworkBooks(booksFor_(classId, studentId), own.concat(shared)), own, shared);
  }

  /** Books homework may use: the class's, and for a student's own items their 개별 교재 in that class. */
  function booksFor_(classId, studentId) {
    var books = LMS.classTextbooks(ctx.requireClass(classId));
    var student = studentId ? LMS.findById(table('Students'), 'student_id', studentId) : null;
    return student ? books.concat(LMS.studentBooksForClass(LMS.studentTextbooks(student), classId)) : books;
  }

  function sentItems_(date, classId, data, studentId) {
    return resolveItems(date, classId, Array.isArray(data.items) ? data.items : data.titles, studentId);
  }

  /**
   * Give items of renamed textbooks their new name and title, and the student lessons of those days the
   * new homework text. names: { book_id: new name }.
   */
  function renameBooks(classId, names) {
    var dates = {};
    var rows = table('HomeworkItems').map(function (row) {
      var book = LMS.homeworkItemBook(row);
      var name = names[book.book_id];
      if (LMS.toStr(row.class_id) !== LMS.toStr(classId) || !name || name === book.book_name) return row;
      dates[LMS.toStr(row.lesson_date)] = true;
      return Object.assign({}, row, { book_name: name, title: LMS.homeworkTitle(name, book.text), updated_at: ctx.now() });
    });
    if (!Object.keys(dates).length) return;
    saveTable('HomeworkItems', rows);
    Object.keys(dates).forEach(function (date) { sessionSync.afterHomeworkChanged(date, classId); });
  }

  function saveSessionHomework(data) {
    data = data || {};
    var date = LMS.toStr(data.lesson_date || data.date);
    var classId = LMS.toStr(data.class_id);
    ctx.requireClass(classId);
    if (!LMS.isIsoDate(date)) throw new Error('수업 날짜가 올바르지 않습니다.');
    replaceHomeworkItems_(date, classId, '', sentItems_(date, classId, data, ''));
    return getSessionHomework(date, classId);
  }

  function saveStudentHomeworkItems(data) {
    data = data || {};
    var date = LMS.toStr(data.lesson_date || data.date);
    var classId = LMS.toStr(data.class_id);
    var studentId = LMS.toStr(data.student_id);
    ctx.requireClass(classId);
    ctx.requireStudent(studentId);
    if (!LMS.isIsoDate(date)) throw new Error('수업 날짜가 올바르지 않습니다.');
    if (Object.prototype.hasOwnProperty.call(data, 'replace_class') ||
        Object.prototype.hasOwnProperty.call(data, 'homework_replace_class')) {
      setHomeworkReplaceOn_(date, classId, studentId,
        data.replace_class !== undefined ? data.replace_class : data.homework_replace_class);
    }
    if (Array.isArray(data.items) || Array.isArray(data.titles)) {
      replaceHomeworkItems_(date, classId, studentId, sentItems_(date, classId, data, studentId));
    } else {
      sessionSync.afterHomeworkChanged(date, classId);
    }
    return {
      lesson_date: date,
      class_id: classId,
      student_id: studentId,
      homework_replace_class: homeworkReplaceOn_(date, classId, studentId),
      items: getSessionHomework(date, classId).items.filter(function (it) {
        return LMS.toStr(it.student_id) === studentId;
      })
    };
  }

  /**
   * Class-day write path for homework: settle class + personal lines, apply prior checks, then
   * optionally replace today's class/personal items (same guards as saveTodaySession used to inline).
   * assertStudent(studentId) runs before each check/student write so roster rules stay with ClassDay.
   * Returns settled items for lesson row text and grades for assignment_completion.
   */
  function applyClassDayHomework(opts) {
    opts = opts || {};
    var date = LMS.toStr(opts.date);
    var classId = LMS.toStr(opts.classId);
    var students = Array.isArray(opts.students) ? opts.students : [];
    var prior = opts.prior || {};
    var assertStudent = typeof opts.assertStudent === 'function' ? opts.assertStudent : function () {};

    var classItems = resolveItems(date, classId, opts.homework_items, '');
    var personalByStudent = {};
    students.forEach(function (s) {
      personalByStudent[LMS.toStr(s.student_id)] = resolveItems(date, classId, s.personal_homework, LMS.toStr(s.student_id));
    });

    var grades = {};
    var checks = Array.isArray(prior.checks) ? prior.checks : [];
    checks.forEach(function (c) { assertStudent(c && c.student_id); });
    // A 결석 student's homework is not graded today: the lesson save marks those checks 결석.
    var absentToday = {};
    students.forEach(function (s) {
      if (LMS.toStr(s.attendance) === '결석') absentToday[LMS.toStr(s.student_id)] = true;
    });
    checks = checks.filter(function (c) { return !absentToday[LMS.toStr(c && c.student_id)]; });
    if (LMS.isIsoDate(LMS.toStr(prior.assigned_date)) && checks.length) {
      var checked = saveHomeworkChecks({
        lesson_date: prior.assigned_date,
        class_id: classId,
        check_date: date,
        checks: checks
      });
      (checked.grades || []).forEach(function (g) { grades[g.student_id] = g.assignment_completion; });
    }
    if (Array.isArray(opts.homework_items)) {
      saveSessionHomework({ lesson_date: date, class_id: classId, items: classItems });
    }
    students.forEach(function (s) {
      if (!Array.isArray(s.personal_homework) && s.homework_replace_class === undefined) return;
      var hwPayload = {
        lesson_date: date,
        class_id: classId,
        student_id: s.student_id,
        homework_replace_class: s.homework_replace_class
      };
      if (Array.isArray(s.personal_homework)) hwPayload.items = personalByStudent[LMS.toStr(s.student_id)];
      saveStudentHomeworkItems(hwPayload);
    });
    return { classItems: classItems, personalByStudent: personalByStudent, grades: grades };
  }

  /**
   * How many stored checks would be deleted if this owner's items were replaced by `lines`
   * (same LMS.matchHomeworkRows as the save). Used by agent preview; not a write.
   */
  function previewDroppedChecks(date, classId, studentId, lines) {
    date = LMS.toStr(date);
    classId = LMS.toStr(classId);
    studentId = LMS.toStr(studentId);
    var owned = table('HomeworkItems').filter(function (row) {
      return LMS.toStr(row.lesson_date) === date &&
        LMS.toStr(row.class_id) === classId &&
        LMS.toStr(row.student_id) === studentId;
    });
    var removed = LMS.matchHomeworkRows(owned, lines || []).removed.map(function (row) {
      return LMS.toStr(row.item_id);
    });
    if (!removed.length) return 0;
    return table('HomeworkChecks').filter(function (c) {
      return removed.indexOf(LMS.toStr(c.item_id)) !== -1;
    }).length;
  }

  /**
   * Date whose homework is checked at the lesson on `date`: the previous scheduled meeting, or a
   * later recorded day (a makeup, or a day of the class's old timetable) when there is one.
   */
  function priorLessonDate_(cls, date) {
    var best = LMS.previousMeetingDateFor(cls, date, ctx.examPeriods_());
    var floor = best || LMS.addDays(date, -90);
    var classId = LMS.toStr(cls.class_id);
    var consider = function (row) {
      var d = LMS.toStr(row.lesson_date);
      if (LMS.toStr(row.class_id) !== classId || d >= date || d <= floor || (best && d <= best)) return;
      best = d;
    };
    table('Lessons').forEach(consider);
    table('ClassSessions').forEach(consider);
    table('HomeworkItems').forEach(consider);
    return best;
  }

  /**
   * Recorded lesson day (Lessons or ClassSessions) that checked the homework given on
   * `assignedDate`: the earliest one whose prior lesson is `assignedDate`, or '' if none yet.
   */
  function checkingLessonDate_(cls, assignedDate) {
    var classId = LMS.toStr(cls.class_id);
    assignedDate = LMS.toStr(assignedDate);
    var seen = {};
    var dates = [];
    var collect = function (row) {
      var d = LMS.toStr(row.lesson_date);
      if (LMS.toStr(row.class_id) !== classId || d <= assignedDate || seen[d]) return;
      seen[d] = true;
      dates.push(d);
    };
    table('Lessons').forEach(collect);
    table('ClassSessions').forEach(collect);
    dates.sort();
    for (var i = 0; i < dates.length; i++) {
      var prior = priorLessonDate_(cls, dates[i]);
      if (prior === assignedDate) return dates[i];
      if (prior > assignedDate) break;
    }
    return '';
  }

  /**
   * After the homework items of `date` change, the auto grades written on the lesson that checked
   * them follow the new items. A grade the teacher picked by hand (≠ the old auto grade) is kept.
   */
  function regradeCheckedLesson_(date, classId, oldItems, oldChecks) {
    if (!oldChecks.length) return;
    var cls = LMS.findById(table('Classes'), 'class_id', classId);
    if (!cls) return;
    var checkDate = checkingLessonDate_(cls, date);
    if (!checkDate) return;
    var items = sessionSync.homeworkItems(date, classId);
    var ids = {};
    items.forEach(function (it) { ids[LMS.toStr(it.item_id)] = true; });
    var checks = table('HomeworkChecks').filter(function (c) { return !!ids[LMS.toStr(c.item_id)]; });
    var allOld = sessionSync.homeworkItems(date, classId);
    // Merge previous snapshot of the edited owner into the current full list for "before" grades.
    var oldById = {};
    (oldItems || []).forEach(function (it) { oldById[LMS.toStr(it.item_id)] = it; });
    var beforeItems = allOld.map(function (it) {
      return oldById[LMS.toStr(it.item_id)] || it;
    }).concat((oldItems || []).filter(function (it) {
      return !ids[LMS.toStr(it.item_id)];
    }));
    var lessons = table('Lessons');
    var changed = false;
    lessons.forEach(function (row) {
      if (LMS.toStr(row.class_id) !== LMS.toStr(classId) || LMS.toStr(row.lesson_date) !== checkDate) return;
      var replace = homeworkReplaceOn_(date, classId, row.student_id);
      var before = homeworkCompletionForStudent_(
        LMS.homeworkItemsForStudent(beforeItems, row.student_id, replace), oldChecks, row.student_id
      ).grade;
      if (!before || LMS.toStr(row.assignment_completion) !== before) return;
      var after = homeworkCompletionForStudent_(
        LMS.homeworkItemsForStudent(items, row.student_id, replace), checks, row.student_id
      ).grade;
      if (after === before) return;
      row.assignment_completion = after;
      row.updated_at = ctx.now();
      changed = true;
    });
    if (changed) saveTable('Lessons', lessons);
  }

  function homeworkCompletionForStudent_(items, checks, studentId) {
    var list = items || [];
    if (!list.length) return { done: 0, total: 0, absent: 0, grade: '', score: null };
    var letters = [];
    var done = 0;
    var absent = 0;
    list.forEach(function (it) {
      var itemId = LMS.toStr(it.item_id);
      if (!itemId) return;
      var hit = (checks || []).filter(function (c) {
        return LMS.toStr(c.item_id) === itemId && LMS.toStr(c.student_id) === LMS.toStr(studentId);
      })[0];
      if (hit && LMS.isAbsentMark(hit.status)) absent += 1;
      var grade = hit ? LMS.homeworkGrade(hit.status) : '';
      if (!grade) return;
      letters.push(grade);
      if (LMS.isHomeworkDone(grade)) done += 1;
    });
    var agg = LMS.aggregateAssignmentGrades(letters);
    return {
      done: done,
      // 결석 cells are neither done nor owed.
      total: list.filter(function (it) { return LMS.toStr(it.item_id); }).length - absent,
      absent: absent,
      grade: agg.grade,
      score: agg.score
    };
  }

  function effectiveHomeworkItems_(items, date, classId, studentId) {
    return LMS.homeworkItemsForStudent(items, studentId, homeworkReplaceOn_(date, classId, studentId));
  }

  /** Stored letters of the homework a student lesson checked (the items given at the lesson before it). */
  function checkedStatuses(lesson) {
    var cls = LMS.findById(table('Classes'), 'class_id', lesson.class_id);
    var date = cls && LMS.isIsoDate(LMS.toStr(lesson.lesson_date)) ? priorLessonDate_(cls, lesson.lesson_date) : '';
    if (!date) return [];
    var ids = effectiveHomeworkItems_(sessionSync.homeworkItems(date, cls.class_id), date, cls.class_id, lesson.student_id)
      .map(function (it) { return LMS.toStr(it.item_id); });
    return table('HomeworkChecks').filter(function (c) {
      return LMS.toStr(c.student_id) === LMS.toStr(lesson.student_id) && ids.indexOf(LMS.toStr(c.item_id)) !== -1;
    }).map(function (c) { return LMS.toStr(c.status).toUpperCase(); }).filter(Boolean);
  }

  /**
   * Keep homework checks in step with a lesson's attendance. entries: [{ lesson, wasAbsent }], where
   * lesson is the saved row and wasAbsent its attendance before the save.
   * - 결석 now: every check that lesson would have graded (the homework given at the lesson before it)
   *   becomes the 결석 mark. A grade already there is kept in status_before_absent. A lesson that was
   *   already 결석 only fills ungraded cells, so a grade entered later (homework shown afterwards) stays.
   * - 출석 again: 결석 marks go back to the kept grade, or to ungraded.
   */
  function syncAbsences(entries) {
    var rows = table('HomeworkChecks');
    var byKey = {};
    rows.forEach(function (r) { byKey[LMS.toStr(r.item_id) + '|' + LMS.toStr(r.student_id)] = r; });
    var dropped = [];
    var regrade = [];
    var changed = false;
    var ts = ctx.now();
    (entries || []).forEach(function (entry) {
      var lesson = entry && entry.lesson;
      if (!lesson) return;
      var nowAbsent = LMS.toStr(lesson.attendance) === '결석';
      var wasAbsent = !!entry.wasAbsent;
      if (!nowAbsent && !wasAbsent) return;
      var cls = LMS.findById(table('Classes'), 'class_id', lesson.class_id);
      var date = cls && LMS.isIsoDate(LMS.toStr(lesson.lesson_date)) ? priorLessonDate_(cls, lesson.lesson_date) : '';
      if (!date) return;
      var sid = LMS.toStr(lesson.student_id);
      var items = effectiveHomeworkItems_(sessionSync.homeworkItems(date, cls.class_id), date, cls.class_id, sid)
        .filter(function (it) { return LMS.toStr(it.item_id); });
      items.forEach(function (it) {
        var itemId = LMS.toStr(it.item_id);
        var key = itemId + '|' + sid;
        var row = byKey[key];
        if (nowAbsent) {
          if (!row) {
            row = {
              check_id: ctx.nextIds('HWC', 1)[0], item_id: itemId, student_id: sid,
              status: LMS.ABSENT_MARK, created_at: ts, updated_at: ts
            };
            byKey[key] = row;
            rows.push(row);
            changed = true;
          } else if (!LMS.isAbsentMark(row.status) && !(wasAbsent && LMS.homeworkGrade(row.status))) {
            row.status_before_absent = LMS.toStr(row.status);
            row.status = LMS.ABSENT_MARK;
            row.updated_at = ts;
            changed = true;
          }
        } else if (row && LMS.isAbsentMark(row.status)) {
          var kept = LMS.homeworkGrade(row.status_before_absent);
          if (kept) {
            row.status = kept;
            row.status_before_absent = '';
            row.updated_at = ts;
          } else {
            dropped.push(row);
            delete byKey[key];
          }
          changed = true;
        }
      });
      // 출석 again with no grade of its own: the day takes the grade of what was graded meanwhile.
      if (!nowAbsent && !LMS.toStr(lesson.assignment_completion)) {
        regrade.push({ lesson_id: LMS.toStr(lesson.lesson_id), items: items, student_id: sid });
      }
    });
    if (dropped.length) rows = rows.filter(function (r) { return dropped.indexOf(r) === -1; });
    if (changed) saveTable('HomeworkChecks', rows);
    if (regrade.length) {
      var lessons = table('Lessons');
      var lessonsChanged = false;
      regrade.forEach(function (g) {
        var grade = homeworkCompletionForStudent_(g.items, rows, g.student_id).grade;
        var row = grade ? LMS.findById(lessons, 'lesson_id', g.lesson_id) : null;
        if (!row || LMS.toStr(row.assignment_completion) || LMS.toStr(row.attendance) === '결석') return;
        row.assignment_completion = grade;
        lessonsChanged = true;
      });
      if (lessonsChanged) saveTable('Lessons', lessons);
    }
    return changed;
  }

  /**
   * After the homework items of `date` change: a student who was 결석 at the lesson that checked
   * them gets the 결석 mark on the new items too, instead of an ungraded cell.
   */
  function markAbsentOnNewItems_(date, classId) {
    var cls = LMS.findById(table('Classes'), 'class_id', classId);
    var checkDate = cls ? checkingLessonDate_(cls, date) : '';
    if (!checkDate) return;
    var absent = table('Lessons').filter(function (l) {
      return LMS.toStr(l.class_id) === LMS.toStr(classId) && LMS.toStr(l.lesson_date) === checkDate &&
        LMS.toStr(l.attendance) === '결석';
    }).map(function (l) { return { lesson: l, wasAbsent: true }; });
    if (absent.length) syncAbsences(absent);
  }

  function saveHomeworkChecks(data) {
    data = data || {};
    var date = LMS.toStr(data.lesson_date || data.assigned_date || data.date);
    var classId = LMS.toStr(data.class_id);
    var checkDate = LMS.toStr(data.check_date);
    var cls = ctx.requireClass(classId);
    if (!LMS.isIsoDate(date)) throw new Error('숙제 배정일 형식이 올바르지 않습니다.');
    if (checkDate && !LMS.isIsoDate(checkDate)) {
      throw new Error('확인일 형식이 올바르지 않습니다.');
    }
    var session = getSessionHomework(date, classId);
    var items = session.items;
    if (session.from_legacy && items.length) {
      session = saveSessionHomework({
        lesson_date: date,
        class_id: classId,
        items: items.filter(LMS.isClassHomeworkItem).map(function (it) { return { title: it.title }; })
      });
      items = session.items;
    }
    if (!items.length) throw new Error('확인할 숙제 항목이 없습니다.');
    if (!checkDate || priorLessonDate_(cls, checkDate) !== date) checkDate = checkingLessonDate_(cls, date);
    var itemById = {};
    items.forEach(function (it) { itemById[LMS.toStr(it.item_id)] = it; });
    var classItems = items.filter(LMS.isClassHomeworkItem);
    var incoming = Array.isArray(data.checks) ? data.checks : [];
    var rows = table('HomeworkChecks');
    var ts = ctx.now();
    var byKey = {};
    rows.forEach(function (row, idx) {
      byKey[LMS.toStr(row.item_id) + '|' + LMS.toStr(row.student_id)] = idx;
    });
    var studentIds = {};
    incoming.forEach(function (c) {
      var itemId = LMS.toStr(c.item_id);
      var studentId = LMS.toStr(c.student_id);
      if (!itemId && c.index !== undefined && c.index !== null && classItems[Number(c.index)]) {
        itemId = LMS.toStr(classItems[Number(c.index)].item_id);
      }
      if (!itemId && c.title) {
        var byTitle = effectiveHomeworkItems_(items, date, classId, studentId).filter(function (it) {
          return LMS.toStr(it.title) === LMS.toStr(c.title);
        });
        if (byTitle.length > 1) throw new Error('같은 제목의 숙제가 여러 개입니다: ' + LMS.toStr(c.title) + '. 항목 번호(item_id)로 골라 주세요.');
        if (byTitle.length) itemId = LMS.toStr(byTitle[0].item_id);
      }
      var item = itemById[itemId];
      if (!item) throw new Error('숙제 항목을 찾을 수 없습니다.');
      ctx.requireStudent(studentId);
      var owner = LMS.toStr(item.student_id);
      if (owner && owner !== studentId) throw new Error('다른 학생의 개인 숙제는 확인할 수 없습니다.');
      var raw = LMS.toStr(c.status);
      var status = raw ? LMS.homeworkGrade(raw) : '';
      if (raw && !status) throw new Error('숙제 등급은 A, B, C 중 하나입니다.');
      studentIds[studentId] = true;
      var key = itemId + '|' + studentId;
      if (!status) {
        if (Object.prototype.hasOwnProperty.call(byKey, key)) {
          rows.splice(byKey[key], 1);
          byKey = {};
          rows.forEach(function (row, idx) {
            byKey[LMS.toStr(row.item_id) + '|' + LMS.toStr(row.student_id)] = idx;
          });
        }
        return;
      }
      if (Object.prototype.hasOwnProperty.call(byKey, key)) {
        var existing = rows[byKey[key]];
        // A grade entered over a 결석 mark is the real one from now on.
        if (LMS.isAbsentMark(existing.status)) existing.status_before_absent = '';
        existing.status = status;
        existing.updated_at = ts;
      } else {
        var created = {
          check_id: ctx.nextIds('HWC', 1)[0],
          item_id: itemId,
          student_id: studentId,
          status: status,
          created_at: ts,
          updated_at: ts
        };
        byKey[key] = rows.length;
        rows.push(created);
      }
    });
    saveTable('HomeworkChecks', rows);

    var checksForItems = rows.filter(function (c) {
      return !!itemById[LMS.toStr(c.item_id)];
    });
    var grades = [];
    var gradeByStudent = {};
    Object.keys(studentIds).forEach(function (studentId) {
      var effective = effectiveHomeworkItems_(items, date, classId, studentId);
      var comp = homeworkCompletionForStudent_(effective, checksForItems, studentId);
      grades.push({
        student_id: studentId,
        done: comp.done,
        total: comp.total,
        score: comp.score,
        assignment_completion: comp.grade
      });
      gradeByStudent[studentId] = comp.grade;
    });
    if (checkDate && Object.keys(gradeByStudent).length) {
      var lessonRows = table('Lessons');
      var lessonsChanged = false;
      lessonRows.forEach(function (row) {
        if (LMS.toStr(row.class_id) !== classId || LMS.toStr(row.lesson_date) !== checkDate) return;
        var sid = LMS.toStr(row.student_id);
        if (!Object.prototype.hasOwnProperty.call(gradeByStudent, sid)) return;
        // A 결석 day keeps its mark even when the homework is graded afterwards.
        if (LMS.toStr(row.attendance) === '결석') return;
        row.assignment_completion = gradeByStudent[sid];
        row.updated_at = ts;
        lessonsChanged = true;
      });
      if (lessonsChanged) saveTable('Lessons', lessonRows);
    }

    return {
      assigned_date: date,
      check_date: checkDate,
      class_id: classId,
      items: items,
      checks: checksForItems,
      grades: grades
    };
  }

  function buildHomeworkSlot_(classId, className, checkDate, assignedDate, rosterIds) {
    var session = assignedDate ? getSessionHomework(assignedDate, classId) : { items: [], checks: [] };
    var items = session.items || [];
    var checks = session.checks || [];
    var classItems = items.filter(LMS.isClassHomeworkItem);
    var itemCount = classItems.filter(function (it) { return it.item_id || it.title; }).length;
    var doneCells = 0;
    var totalCells = 0;
    var studentsIncomplete = 0;
    (rosterIds || []).forEach(function (studentId) {
      var effective = assignedDate
        ? effectiveHomeworkItems_(items.filter(function (it) { return it.item_id; }), assignedDate, classId, studentId)
        : [];
      var comp = homeworkCompletionForStudent_(effective, checks, studentId);
      if (!items.some(function (it) { return it.item_id; }) && itemCount) {
        // legacy titles without ids: treat as incomplete until materialized
        studentsIncomplete += 1;
        return;
      }
      doneCells += comp.done;
      totalCells += comp.total;
      if (comp.total && comp.done < comp.total) studentsIncomplete += 1;
      if (!comp.total && !comp.absent && (itemCount || effective.length)) studentsIncomplete += 1;
    });
    return {
      check_date: checkDate,
      assigned_date: assignedDate || '',
      items: classItems.map(function (it) {
        return { item_id: it.item_id, title: it.title, sort_order: it.sort_order, scope: 'class' };
      }),
      completion: {
        done: doneCells,
        total: totalCells,
        students_incomplete: studentsIncomplete,
        item_count: itemCount,
        student_count: (rosterIds || []).length
      }
    };
  }

  function getWeeklyHomeworkDashboard(anchorDate) {
    anchorDate = anchorDate || ctx.today();
    if (!LMS.isIsoDate(anchorDate)) throw new Error('날짜 형식이 올바르지 않습니다.');
    var week = LMS.weekRange(anchorDate);
    var periods = ctx.examPeriods_();
    var classes = table('Classes').filter(function (c) {
      return LMS.toStr(c.status) === '운영';
    }).sort(function (a, b) {
      return LMS.toStr(a.class_name).localeCompare(LMS.toStr(b.class_name), 'ko');
    });
    var result = classes.map(function (cls) {
      var meetingDates = LMS.classMeetingDatesFor(cls, week.start, week.end, periods);
      var slots = meetingDates.map(function (checkDate) {
        var rosterIds = ctx.assignments.recordTargets(cls.class_id, checkDate).students.map(function (s) {
          return s.student_id;
        });
        var assigned = priorLessonDate_(cls, checkDate);
        return buildHomeworkSlot_(cls.class_id, cls.class_name, checkDate, assigned, rosterIds);
      });
      var incompleteSlots = slots.filter(function (s) {
        return s.completion.item_count > 0 && s.completion.students_incomplete > 0;
      }).length;
      return {
        class_id: cls.class_id,
        class_name: cls.class_name,
        weekday: cls.weekday,
        slots: slots,
        incomplete_slot_count: incompleteSlots
      };
    }).filter(function (row) {
      return row.slots.length > 0;
    });
    return {
      anchor_date: anchorDate,
      week_start: week.start,
      week_end: week.end,
      week_label: LMS.formatKoreanDate(week.start) + ' ~ ' + LMS.formatKoreanDate(week.end),
      classes: result
    };
  }

  return {
    getSessionHomework: getSessionHomework,
    resolveItems: resolveItems,
    renameBooks: renameBooks,
    checkedStatuses: checkedStatuses,
    saveSessionHomework: saveSessionHomework,
    saveStudentHomeworkItems: saveStudentHomeworkItems,
    applyClassDayHomework: applyClassDayHomework,
    previewDroppedChecks: previewDroppedChecks,
    saveHomeworkChecks: saveHomeworkChecks,
    syncAbsences: syncAbsences,
    getWeeklyHomeworkDashboard: getWeeklyHomeworkDashboard,
    homeworkReplaceOn_: homeworkReplaceOn_,
    enrichHomeworkItem_: enrichHomeworkItem_,
    priorLessonDate_: priorLessonDate_,
    checkingLessonDate_: checkingLessonDate_,
    effectiveHomeworkItems_: effectiveHomeworkItems_
  };
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = LMS;
}
