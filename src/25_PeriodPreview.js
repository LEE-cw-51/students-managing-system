/**
 * 시험대비 기간 변경 미리보기: runs the real command on copies of the rows and compares which days
 * each class meets before and after. Saves nothing.
 * Server-only: reads tables, so it is not imported by the browser.
 */
var LMS = (typeof LMS !== 'undefined') ? LMS : {};
if (typeof module !== 'undefined' && module.exports && typeof require === 'function') {
  LMS = require('./00_Core.js');
  require('./02_Assignments.js');
  require('./09_ExamPeriods.js');
}

/** ctx: table, today, now. */
LMS.createPeriodPreview = function (ctx) {
  var NO_WRITE = function () { throw new Error('미리보기에서는 새 항목을 만들 수 없습니다.'); };

  /** ExamPeriods commands over copied rows: { table, periods }. */
  function sandbox() {
    var copies = {};
    var table = function (name) {
      if (!copies[name]) copies[name] = JSON.parse(JSON.stringify(ctx.table(name)));
      return copies[name];
    };
    var base = {
      table: table,
      saveTable: function (name, rows) { copies[name] = rows; },
      today: ctx.today,
      now: ctx.now,
      nextIds: NO_WRITE
    };
    var assignments = LMS.createAssignments(base);
    return {
      table: table,
      periods: LMS.createExamPeriods(Object.assign({}, base, { assignments: assignments, requireStudent: NO_WRITE }))
    };
  }

  var COMMANDS = {
    dates: function (periods, id, change) { return periods.updateDates(id, change); },
    close: function (periods, id) { return periods.close(id); },
    reopen: function (periods, id) { return periods.reopen(id); },
    suspended: function (periods, id, change) { return periods.setSuspended(id, change.class_ids); },
    windows: function (periods, id, change) { return periods.setClassWindows(id, change.class_id, change.windows); }
  };

  function meetingDays(table, classId, from, to) {
    return LMS.classMeetingDatesFor(LMS.findById(table('Classes'), 'class_id', classId), from, to, table('ExamPeriods'));
  }

  /** Students whose placement in the period's exam-prep classes starts or ends on another day. */
  function movedStudents(after) {
    var old = ctx.table('StudentClasses');
    var ids = after.table('StudentClasses').filter(function (r) {
      var was = LMS.findById(old, 'id', r.id);
      return was && ['status', 'start_date', 'end_date'].some(function (k) { return LMS.toStr(was[k]) !== LMS.toStr(r[k]); });
    }).map(function (r) { return LMS.toStr(r.student_id); });
    return LMS.uniqueIds(ids).map(function (id) {
      var s = LMS.findById(ctx.table('Students'), 'student_id', id);
      return s ? s.name : id;
    });
  }

  /**
   * change: { kind: 'dates', title, start_date, end_date } | { kind: 'close' } | { kind: 'reopen' } |
   * { kind: 'suspended', class_ids } | { kind: 'windows', class_id, windows }.
   * Returns { classes: [{ class_id, class_name, added, removed, added_past, removed_recorded }], students }
   * with only the classes whose meeting days change (removed lists today and later). Throws what the command would throw.
   */
  function previewPeriodChange(periodId, change) {
    var run = COMMANDS[change && change.kind];
    if (!run) throw new Error('미리 볼 변경을 확인할 수 없습니다.');
    var after = sandbox();
    var before = LMS.findById(ctx.table('ExamPeriods'), 'exam_period_id', periodId);
    run(after.periods, periodId, change);
    var next = after.periods.find(periodId);
    var from = before.start_date < next.start_date ? before.start_date : next.start_date;
    var to = before.end_date > next.end_date ? before.end_date : next.end_date;
    var ids = LMS.uniqueIds(LMS.suspendedClassIds(before).concat(LMS.suspendedClassIds(next), after.periods.classIds(periodId)));
    var lessons = ctx.table('Lessons');
    var today = ctx.today();
    var classes = ids.filter(function (id) { return LMS.findById(ctx.table('Classes'), 'class_id', id); }).map(function (id) {
      var cls = LMS.findById(ctx.table('Classes'), 'class_id', id);
      // A closed exam-prep class reads as never meeting; its past days are not a change to report.
      var examClass = LMS.toStr(cls.class_type) === '시험대비';
      var was = meetingDays(ctx.table, id, from, to);
      var will = meetingDays(after.table, id, from, to);
      var recorded = function (d) {
        return lessons.some(function (l) { return LMS.toStr(l.class_id) === id && LMS.toStr(l.lesson_date) === d; });
      };
      var added = will.filter(function (d) { return was.indexOf(d) === -1; });
      var removed = was.filter(function (d) { return will.indexOf(d) === -1; });
      var added_past = examClass ? [] : added.filter(function (d) { return d < today && !recorded(d); });
      return {
        class_id: id,
        class_name: cls.class_name,
        // Past unrecorded days belong only in added_past ("기록 없음"), not "생기는 날".
        added: added.filter(function (d) { return added_past.indexOf(d) === -1; }),
        removed: removed.filter(function (d) { return d >= today && !recorded(d); }),
        added_past: added_past,
        removed_recorded: examClass ? [] : removed.filter(recorded)
      };
    }).filter(function (c) {
      return c.added.length || c.removed.length || c.removed_recorded.length || c.added_past.length;
    });
    return { classes: classes, students: movedStudents(after) };
  }

  return { previewPeriodChange: previewPeriodChange };
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = LMS;
}
