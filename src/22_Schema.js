/**
 * Schema versioning and migrations for lms.kv JSON stores.
 * Idempotent steps versioned in _Meta under LMS.SCHEMA_META_KEY.
 * Server-only: reads and writes tables.
 */
var LMS = (typeof LMS !== 'undefined') ? LMS : {};
if (typeof module !== 'undefined' && module.exports && typeof require === 'function') {
  LMS = require('./00_Core.js');
}

/** v10: what a letter of the A–F scale becomes. */
var TO_THREE_GRADES = { B: 'B', C: 'B', D: 'B', E: 'C', F: 'C' };
/** Last lesson day graded on the first A·B·C scale (A 90%+, B 70%+, C below), before A–F. */
var THREE_GRADES_UNTIL = '2026-10-31';

/** How a lesson grade was worked out from its checks before v10: the A–F average, and the share of A before that. */
var OLD_AUTO_GRADES = [
  function (statuses) {
    var points = { A: 100, B: 89, C: 79, D: 69, E: 59, F: 50 };
    var average = statuses.reduce(function (sum, s) { return sum + (points[s] || 0); }, 0) / statuses.length;
    var band = [['A', 90], ['B', 80], ['C', 70], ['D', 60], ['E', 51]].filter(function (b) { return average >= b[1]; })[0];
    return band ? band[0] : 'F';
  },
  function (statuses) {
    var share = statuses.filter(function (s) { return s === 'A'; }).length / statuses.length;
    return share >= 0.9 ? 'A' : share >= 0.7 ? 'B' : 'C';
  }
];

/**
 * ctx: table, saveTable, nextIds, checkedStatuses(lesson) → letters of the homework checked at it,
 * syncAbsences(entries) → homework checks follow lesson attendance.
 * Callers run commands inside the service transaction.
 */
/** Schema version recorded in a workspace's _Meta rows (1 when none is recorded). */
LMS.schemaVersionOf = function (metaRows) {
  var row = LMS.findById(metaRows || [], 'prefix', LMS.SCHEMA_META_KEY);
  var v = row ? parseInt(row.next_seq, 10) : 1;
  return isFinite(v) ? v : 1;
};

/**
 * What the teacher reads when this code is older than the stored data: a newer release already
 * changed the data's shape, so this release may show it but must not save into it.
 */
LMS.schemaAheadMessage = function (stored) {
  return '이 데이터는 더 새 버전의 앱에서 저장한 것입니다(데이터 v' + stored + ', 지금 앱 v' + LMS.SCHEMA_VERSION + '). ' +
    '지금 열린 버전에서는 볼 수만 있고 저장할 수 없습니다. 잠시 뒤 새로고침해 주세요.';
};

LMS.createSchema = function (ctx) {
  var table = ctx.table;
  var saveTable = ctx.saveTable;

  function schemaVersion_() {
    return LMS.schemaVersionOf(table('_Meta'));
  }

  /** v7: homework checks store letters. 완료 → A, 미완료 → F (v10 turns F into C). Safe to re-run. */
  function migrateToV7_() {
    var checks = table('HomeworkChecks');
    var checksChanged = false;
    checks.forEach(function (c) {
      var raw = LMS.toStr(c.status);
      if (raw === '완료') { c.status = 'A'; checksChanged = true; }
      else if (raw === '미완료') { c.status = 'F'; checksChanged = true; }
    });
    if (checksChanged) saveTable('HomeworkChecks', checks);

    var rows = table('Settings');
    var settingsChanged = false;
    rows.forEach(function (row) {
      if (row.key === 'assignment_B' && row.value === '89~70%') { row.value = '89~80%'; settingsChanged = true; }
      if (row.key === 'assignment_C' && row.value === '70% 미만') { row.value = '79~70%'; settingsChanged = true; }
    });
    if (settingsChanged) saveTable('Settings', rows);
  }

  /** v8: Classes may carry a special-course window (start_date/end_date). Safe to re-run. */
  function migrateToV8_() {
    var classes = table('Classes');
    var changed = false;
    classes.forEach(function (c) {
      if (!Object.prototype.hasOwnProperty.call(c, 'start_date')) {
        c.start_date = '';
        changed = true;
      }
      if (!Object.prototype.hasOwnProperty.call(c, 'end_date')) {
        c.end_date = '';
        changed = true;
      }
    });
    if (changed) saveTable('Classes', classes);
  }

  /**
   * v9: the textbook name and its history become Classes.textbooks with ids, and units point at their
   * book by id. The old fields stay as they are. A class that already has the list is left alone.
   */
  function migrateToV9_() {
    var classes = table('Classes');
    if (classes.every(LMS.hasTextbookList)) return;
    saveTable('Classes', classes.map(function (c) {
      if (LMS.hasTextbookList(c)) return c;
      var books = LMS.classTextbooks(c).map(function (b) {
        return Object.assign({}, b, { book_id: ctx.nextIds(LMS.PREFIX.textbook, 1)[0] });
      });
      return Object.assign({}, c, { textbooks: books, curriculum: LMS.linkUnits(LMS.jsonList(c.curriculum).filter(Boolean), books) });
    }));
  }

  /** The row with another grade and the old letter kept aside, or the row itself when nothing changes. */
  function withGrade_(row, key, keepKey, next) {
    var old = LMS.toStr(row[key]);
    if (!next || next === old || LMS.toStr(row[keepKey])) return row;
    var out = Object.assign({}, row);
    out[key] = next;
    out[keepKey] = old;
    return out;
  }

  /**
   * A lesson grade on the A–C scale. One that was worked out from the homework checks is worked out
   * again from them, as the letter alone is not enough: until THREE_GRADES_UNTIL a C meant "under 70%",
   * nothing done included, and later it meant 70–79. A grade picked by hand follows its letter.
   */
  function lessonGradeV10_(lesson) {
    var old = LMS.toStr(lesson.assignment_completion).toUpperCase();
    if (!old) return '';
    var statuses = ctx.checkedStatuses(lesson);
    if (statuses.length && OLD_AUTO_GRADES.some(function (grade) { return grade(statuses) === old; })) {
      return LMS.aggregateAssignmentGrades(statuses.map(function (s) { return TO_THREE_GRADES[s] || s; })).grade;
    }
    if (old === 'C' && LMS.toStr(lesson.lesson_date) <= THREE_GRADES_UNTIL) return old;
    return TO_THREE_GRADES[old] || '';
  }

  /**
   * v10: homework grades are A 잘함, B 보통, C 미흡. On a check the old B–D become B and E·F become C;
   * lesson grades follow lessonGradeV10_. The old letter stays in *_before_v10. Runs once: a C written
   * after it means 미흡. The explanation texts follow only where they still are the old defaults.
   */
  function migrateToV10_() {
    // Lessons first: they are worked out from the old letters of the checks.
    saveTable('Lessons', table('Lessons').map(function (l) {
      return withGrade_(l, 'assignment_completion', 'assignment_before_v10', lessonGradeV10_(l));
    }));
    saveTable('HomeworkChecks', table('HomeworkChecks').map(function (c) {
      return withGrade_(c, 'status', 'status_before_v10', TO_THREE_GRADES[LMS.toStr(c.status).toUpperCase()]);
    }));
    var oldTexts = { assignment_A: '100~90%', assignment_B: '89~80%', assignment_C: '79~70%' };
    var unused = ['assignment_D', 'assignment_E', 'assignment_F'];
    saveTable('Settings', table('Settings').filter(function (row) { return unused.indexOf(row.key) === -1; }).map(function (row) {
      return oldTexts[row.key] && row.value === oldTexts[row.key] ? Object.assign({}, row, { value: LMS.DEFAULT_SETTINGS[row.key] }) : row;
    }));
  }

  /**
   * v11: a 결석 day carries the 결석 mark instead of a grade, on the lesson and on the homework checks
   * it would have graded (they used to be saved as the default A). The old values stay in
   * assignment_before_absent / status_before_absent. Safe to re-run.
   */
  function migrateToV11_() {
    var absent = [];
    var changed = false;
    var lessons = table('Lessons').map(function (l) {
      if (LMS.toStr(l.attendance) !== '결석') return l;
      absent.push({ lesson: l, wasAbsent: false });
      if (LMS.isAbsentMark(l.assignment_completion)) return l;
      changed = true;
      var out = Object.assign({}, l, { assignment_completion: LMS.ABSENT_MARK });
      var old = LMS.assignmentCode(l.assignment_completion);
      if (old) out.assignment_before_absent = old;
      return out;
    });
    if (changed) saveTable('Lessons', lessons);
    if (absent.length) ctx.syncAbsences(absent);
  }

  /** Bring stored tables up to LMS.SCHEMA_VERSION. Returns true when anything ran. */
  function ensureSchema() {
    var version = schemaVersion_();
    // Newer data than this code (a rollback, or an old instance still up during a deploy) is left as it
    // is: the version is never lowered, and saveTable refuses to write into it.
    if (version >= LMS.SCHEMA_VERSION) return false;
    // Steps up to v6 were removed once every live database had passed them. Data older than v6 must
    // first be opened with a release that still has them; an empty database starts at the current version.
    if (version < 6 && (table('Students').length || table('Classes').length)) {
      throw new Error('저장된 데이터가 너무 오래된 구조(v' + version + ')입니다. v6까지 올려 주는 이전 버전으로 한 번 접속한 뒤 다시 열어 주세요.');
    }
    if (version < 7) migrateToV7_();
    if (version < 8) migrateToV8_();
    if (version < 9) migrateToV9_();
    if (version < 10) migrateToV10_();
    if (version < 11) migrateToV11_();
    var meta = table('_Meta');
    var row = LMS.findById(meta, 'prefix', LMS.SCHEMA_META_KEY);
    if (!row) {
      row = { prefix: LMS.SCHEMA_META_KEY, next_seq: LMS.SCHEMA_VERSION };
      meta.push(row);
    }
    row.next_seq = LMS.SCHEMA_VERSION;
    saveTable('_Meta', meta);
    return true;
  }

  return {
    ensureSchema: ensureSchema
  };
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = LMS;
}
