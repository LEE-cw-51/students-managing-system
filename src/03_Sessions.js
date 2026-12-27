/**
 * Class sessions (ClassSessions) are the source of the class values of a lesson date: progress,
 * test difficulty, max score and scope, plus the homework text of the date's checklist. Student
 * lessons carry copies of them; every copy and write-back between the two goes through this module.
 * Terms follow GLOSSARY.md (반 기록, 학생 수업 기록). Server-only.
 */
var LMS = (typeof LMS !== 'undefined') ? LMS : {};
if (typeof module !== 'undefined' && module.exports && typeof require === 'function') {
  LMS = require('./00_Core.js');
  require('./27_HomeworkItems.js');
}

/**
 * ctx: { table(name) → rows, saveTable(name, rows), now() → timestamp, nextIds(prefix, count),
 * saveHomework(date, classId, lines) → replaces the date's checklist }. Callers run commands
 * inside the service transaction.
 */
LMS.createSessionSync = function (ctx) {
  var table = ctx.table;
  var saveTable = ctx.saveTable;

  function sameDay(row, date, classId) {
    return LMS.sessionKey(row.lesson_date, row.class_id) === LMS.sessionKey(date, classId);
  }

  /** The (date, class) session row, or null. */
  function find(date, classId) {
    var rows = table('ClassSessions');
    for (var i = 0; i < rows.length; i++) {
      if (sameDay(rows[i], date, classId)) return rows[i];
    }
    return null;
  }

  /**
   * Merge the given session fields into the (date, class) row, creating it when missing. A progress
   * text that differs from the stored one, sent without book_progress, replaces the per-textbook list.
   */
  function upsert(fields) {
    var date = LMS.toStr(fields.lesson_date);
    var classId = LMS.toStr(fields.class_id);
    var rows = table('ClassSessions');
    var row = find(date, classId);
    var ts = ctx.now();
    if (!row) {
      row = {
        session_id: ctx.nextIds('SES', 1)[0],
        lesson_date: date,
        class_id: classId,
        progress: '',
        content: '',
        test_title: '',
        test_max_score: '',
        test_difficulty: '',
        test_scope: '',
        class_notice: '',
        memo: '',
        book_progress: [],
        created_at: ts,
        updated_at: ts
      };
      rows.push(row);
    }
    if (fields.book_progress !== undefined) row.book_progress = fields.book_progress;
    else if (fields.progress !== undefined && LMS.toStr(fields.progress) !== LMS.toStr(row.progress)) row.book_progress = [];
    LMS.CLASS_SESSION_FIELDS.forEach(function (key) {
      if (Object.prototype.hasOwnProperty.call(fields, key) && fields[key] !== undefined) {
        row[key] = fields[key];
      }
    });
    row.updated_at = ts;
    saveTable('ClassSessions', rows);
    return row;
  }

  /** All checklist items of a date (class + personal) in display order. */
  function homeworkItems(date, classId) {
    return table('HomeworkItems').filter(function (row) {
      return LMS.toStr(row.lesson_date) === LMS.toStr(date) &&
        LMS.toStr(row.class_id) === LMS.toStr(classId);
    }).sort(function (a, b) {
      var so = (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0);
      if (so) return so;
      var aPers = LMS.toStr(a.student_id) ? 1 : 0;
      var bPers = LMS.toStr(b.student_id) ? 1 : 0;
      if (aPers !== bPers) return aPers - bPers;
      return LMS.toStr(a.item_id).localeCompare(LMS.toStr(b.item_id));
    });
  }

  function classHomeworkItems(date, classId) {
    return homeworkItems(date, classId).filter(LMS.isClassHomeworkItem);
  }

  function lessonsOn(date, classId) {
    return table('Lessons').filter(function (row) {
      return sameDay(row, date, classId);
    }).sort(function (a, b) {
      return LMS.toStr(a.student_id).localeCompare(LMS.toStr(b.student_id));
    });
  }

  /** The class homework text of a date: shared checklist items, else the text most student rows carry (legacy). */
  function homeworkText(date, classId) {
    var items = classHomeworkItems(date, classId);
    if (items.length) return LMS.joinHomeworkTitles(items);
    return LMS.modeValue(lessonsOn(date, classId).map(function (l) { return LMS.toStr(l.homework); }));
  }

  function effectiveHomeworkText(date, classId, studentId, replaceClass) {
    var items = LMS.homeworkItemsForStudent(homeworkItems(date, classId), studentId, replaceClass);
    return LMS.joinHomeworkTitles(items);
  }

  function tested(row) {
    return LMS.toStr(row.test_status) === '실시';
  }

  /** A student lesson that keeps its own progress instead of the class progress. */
  function ownProgress(row) {
    return LMS.toStr(row.progress_own) === 'Y';
  }

  /** A tested student lesson on its own paper: max score and difficulty are the student's. */
  function ownPaper(row) {
    return tested(row) && LMS.toStr(row.test_own) === 'Y';
  }

  /**
   * Copy the class values of a date onto every student lesson of that date and class. Difficulty
   * and max score go to tested rows only; untested rows carry neither. Test scope is the day's
   * test, so every row of that day gets it (and a cleared scope clears them). Rows with their own
   * progress keep it; rows on their own paper keep its max score and difficulty.
   * options.prevMax: the session max before this save; options.homework: text to use when the date has
   * no checklist.
   */
  function copyToLessons(date, classId, options) {
    options = options || {};
    var session = find(date, classId);
    var allItems = homeworkItems(date, classId);
    var hasChecklist = allItems.length > 0;
    var fallbackHomework = null;
    if (!hasChecklist) {
      if (options.homework !== undefined) fallbackHomework = LMS.toStr(options.homework);
      else fallbackHomework = homeworkText(date, classId);
    }
    if (!session && !hasChecklist && fallbackHomework === null) return;
    var lessons = table('Lessons');
    var prevMax = options.prevMax;
    var changed = false;
    var bookProgress = LMS.bookProgressList(session && session.book_progress);
    lessons.forEach(function (row) {
      if (!sameDay(row, date, classId)) return;
      var next = {};
      // 개별 교재: a 함께 row shows the class progress and its own books after it.
      var own = LMS.bookProgressList(row.own_book_progress);
      var withOwn = LMS.withOwnBookProgress(session ? session.progress : '', bookProgress, own);
      if (session) {
        if (!ownProgress(row)) next.progress = withOwn.progress;
        if (tested(row) && !ownPaper(row)) {
          next.test_difficulty = LMS.toStr(session.test_difficulty);
          // Max score follows the session (a cleared one too) unless the row carries its own value.
          if (LMS.isBlank(row.test_max_score) ||
              (!LMS.isBlank(prevMax) && LMS.toStr(row.test_max_score) === LMS.toStr(prevMax))) {
            next.test_max_score = session.test_max_score;
          }
        } else if (!tested(row)) {
          next.test_difficulty = '';
          next.test_max_score = '';
        }
        // Missing on old rows: leave student copies alone until a save sets the field.
        if (session.test_scope !== undefined) next.test_scope = LMS.toStr(session.test_scope);
      }
      if (hasChecklist) {
        next.homework = effectiveHomeworkText(date, classId, row.student_id, row.homework_replace_class);
      } else if (fallbackHomework !== null) {
        next.homework = fallbackHomework;
      }
      Object.keys(next).forEach(function (k) {
        if (LMS.toStr(row[k]) !== LMS.toStr(next[k])) {
          row[k] = next[k];
          changed = true;
        }
      });
      // A student's own progress is one text, or the own books' list when they replace the class
      // progress (대신). Lessons.book_progress is written only here.
      var books = ownProgress(row) ? own : withOwn.book_progress;
      if (session && JSON.stringify(LMS.bookProgressList(row.book_progress)) !== JSON.stringify(books)) {
        row.book_progress = books;
        changed = true;
      }
    });
    if (changed) saveTable('Lessons', lessons);
  }

  function classSessions(classId) {
    return table('ClassSessions').filter(function (r) { return LMS.toStr(r.class_id) === LMS.toStr(classId); });
  }

  /** The class progress its sessions add up to now; take it before a save to pass to syncClassProgress. */
  function recordedProgress(classId) {
    var cls = LMS.findById(table('Classes'), 'class_id', classId);
    return LMS.latestClassProgress(classSessions(classId), LMS.classTextbooks(cls));
  }

  /**
   * Keep Classes.current_progress on the latest recorded progress. before is recordedProgress before
   * this save. Saving the latest session always sets it. Any other change (an older session, a cleared
   * text) moves it only when the class still shows the recorded text, not one typed by hand.
   */
  function syncClassProgress(session, before) {
    var classId = LMS.toStr(session.class_id);
    var classes = table('Classes');
    var cls = LMS.findById(classes, 'class_id', classId);
    if (!cls) return;
    var next = recordedProgress(classId);
    if (!next) return;
    var isLatest = LMS.toStr(session.progress) && !classSessions(classId).some(function (r) {
      return LMS.toStr(r.progress) && LMS.toStr(r.lesson_date) > LMS.toStr(session.lesson_date);
    });
    if (!isLatest && (next === before || LMS.toStr(cls.current_progress) !== before)) return;
    if (LMS.toStr(cls.current_progress) === next) return;
    cls.current_progress = next;
    cls.updated_at = ctx.now();
    saveTable('Classes', classes);
  }

  /** Save the class record of a date (validated input) and copy it onto its student lessons. */
  function saveSession(input) {
    var prev = find(input.lesson_date, input.class_id);
    var prevMax = prev ? prev.test_max_score : undefined;
    var before = recordedProgress(input.class_id);
    var row = upsert(input);
    copyToLessons(row.lesson_date, row.class_id, { prevMax: prevMax });
    syncClassProgress(row, before);
    return row;
  }

  function saveNotice(date, classId, text) {
    return upsert({ lesson_date: date, class_id: classId, class_notice: LMS.toStr(text) });
  }

  /**
   * After student lessons are saved. Legacy forms send progress / homework / test meta on each
   * student row (rawList[i] is the input of saved[i]): when they do, that becomes the class record;
   * then the class record is copied back onto the rows.
   */
  function afterLessonsSaved(rawList, saved) {
    var groups = {};
    saved.forEach(function (row, i) {
      var key = LMS.sessionKey(row.lesson_date, row.class_id);
      if (!groups[key]) groups[key] = { date: row.lesson_date, classId: row.class_id, raws: [], classRaws: [], testedRaws: [] };
      groups[key].raws.push(rawList[i] || {});
      // Rows with their own books (개별 교재) carry more than the class progress.
      if (!ownProgress(row) && !LMS.bookProgressList(row.own_book_progress).length) groups[key].classRaws.push(rawList[i] || {});
      // An own-paper row never sets the class max or difficulty.
      if (tested(row) && !ownPaper(row)) groups[key].testedRaws.push(rawList[i] || {});
    });
    Object.keys(groups).forEach(function (key) {
      var g = groups[key];
      var fields = {};
      // A student's own progress never becomes the class progress.
      var progress = LMS.modeValue(g.classRaws.map(function (r) { return LMS.toStr(r.progress); }));
      var difficulty = LMS.modeValue(g.testedRaws.map(function (r) { return LMS.toStr(r.test_difficulty); }));
      var max = LMS.modeValue(g.testedRaws.map(function (r) { return LMS.toStr(r.test_max_score); }));
      var session = find(g.date, g.classId);
      if (progress) fields.progress = progress;
      if (difficulty) fields.test_difficulty = difficulty;
      // A partial batch must not move the class max; it only seeds an empty one.
      if (max && !(session && !LMS.isBlank(session.test_max_score))) fields.test_max_score = LMS.toNum(max);
      if (Object.keys(fields).length) {
        var before = recordedProgress(g.classId);
        fields.lesson_date = g.date;
        fields.class_id = g.classId;
        session = upsert(fields);
        syncClassProgress(session, before);
      }
      var homework = LMS.modeValue(g.raws.map(function (r) { return LMS.toStr(r.homework); }));
      var titles = LMS.splitHomeworkLines(homework);
      var classItems = classHomeworkItems(g.date, g.classId);
      // Legacy forms can rewrite an existing class checklist. Skip when personal items exist so a
      // student-specific homework line never becomes the class list. Do not invent a checklist
      // from lesson text alone (that stays the legacy path until checks materialize it).
      // Title text is matched back onto stored items so a page edit keeps book_id and checks.
      if (titles.length && classItems.length &&
          LMS.joinHomeworkTitles(titles.map(function (t) { return { title: t }; })) !== homeworkText(g.date, g.classId)) {
        var hasPersonal = homeworkItems(g.date, g.classId).some(function (it) {
          return !LMS.isClassHomeworkItem(it);
        });
        if (!hasPersonal) {
          var lines = LMS.legacyHomeworkLines(titles, classItems);
          var kept = {};
          lines.forEach(function (line) {
            if (line && typeof line === 'object' && line.item_id) kept[LMS.toStr(line.item_id)] = true;
          });
          var removedIds = classItems.filter(function (it) { return !kept[LMS.toStr(it.item_id)]; })
            .map(function (it) { return LMS.toStr(it.item_id); });
          if (removedIds.length && table('HomeworkChecks').some(function (c) {
            return removedIds.indexOf(LMS.toStr(c.item_id)) !== -1;
          })) {
            throw new Error('숙제 글을 바꾸면 기존 숙제 확인이 지워집니다. 오늘 수업 화면에서 교재별로 고쳐 주세요.');
          }
          ctx.saveHomework(g.date, g.classId, lines);
        }
      }
      copyToLessons(g.date, g.classId, homework ? { homework: homework } : {});
    });
  }

  /** After the date's checklist changed: each student lesson carries their effective homework text. */
  function afterHomeworkChanged(date, classId) {
    var lessons = table('Lessons');
    var changed = false;
    lessons.forEach(function (row) {
      if (LMS.toStr(row.lesson_date) !== LMS.toStr(date)) return;
      if (LMS.toStr(row.class_id) !== LMS.toStr(classId)) return;
      var text = effectiveHomeworkText(date, classId, row.student_id, row.homework_replace_class);
      if (LMS.toStr(row.homework) === text) return;
      row.homework = text;
      row.updated_at = ctx.now();
      changed = true;
    });
    if (changed) saveTable('Lessons', lessons);
  }

  /**
   * Textbooks of the class got new names ({ book_id: name }): its records and the lesson copies show
   * them. before is recordedProgress taken before the rename; a current_progress the teacher typed stays.
   */
  function renameBooks(classId, names, before) {
    var rename = function (row) {
      var list = LMS.bookProgressList(row.book_progress);
      if (LMS.toStr(row.class_id) !== LMS.toStr(classId) ||
          !list.some(function (p) { return names[p.book_id] && names[p.book_id] !== p.name; })) return row;
      var next = list.map(function (p) { return Object.assign({}, p, { name: names[p.book_id] || p.name }); });
      return Object.assign({}, row, { book_progress: next, progress: LMS.bookProgressText(next), updated_at: ctx.now() });
    };
    ['ClassSessions', 'Lessons'].forEach(function (name) {
      var rows = table(name);
      var next = rows.map(rename);
      if (next.some(function (row, i) { return row !== rows[i]; })) saveTable(name, next);
    });
    var after = recordedProgress(classId);
    if (after === before) return;
    saveTable('Classes', table('Classes').map(function (c) {
      return LMS.toStr(c.class_id) === LMS.toStr(classId) && LMS.toStr(c.current_progress) === before
        ? Object.assign({}, c, { current_progress: after }) : c;
    }));
  }

  return {
    find: find,
    recordedProgress: recordedProgress,
    renameBooks: renameBooks,
    homeworkItems: homeworkItems,
    classHomeworkItems: classHomeworkItems,
    effectiveHomeworkText: effectiveHomeworkText,
    saveSession: saveSession,
    saveNotice: saveNotice,
    afterLessonsSaved: afterLessonsSaved,
    afterHomeworkChanged: afterHomeworkChanged
  };
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = LMS;
}
