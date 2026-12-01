/**
 * Data lifecycle: 학생 완전 파기 (hard delete of one student and every row about them).
 * Normal deletion only changes status to 퇴원; this removes the rows. It is manual, never scheduled:
 * the caller must send the student's name as `confirm_name`, which the UI asks the teacher to type.
 * Server-only: reads tables.
 */
var LMS = (typeof LMS !== 'undefined') ? LMS : {};
if (typeof module !== 'undefined' && module.exports && typeof require === 'function') {
  LMS = require('./00_Core.js');
}

/**
 * ctx: table, saveTable, now, requireStudent, examPeriods (recomputeResume, optional).
 * Callers run commands inside the service transaction.
 */
LMS.createLifecycle = function (ctx) {
  var table = ctx.table;
  var saveTable = ctx.saveTable;

  function escapeRegExp(text) {
    return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /** Whether the text mentions the student by id (not as a prefix of a longer id) or by name. */
  function mentioner(student) {
    var idRe = new RegExp(escapeRegExp(LMS.toStr(student.student_id)) + '(?!\\d)');
    var name = LMS.toStr(student.name);
    return function (value) {
      var text = typeof value === 'string' ? value : JSON.stringify(value === undefined ? '' : value);
      return idRe.test(text) || (!!name && text.indexOf(name) !== -1);
    };
  }

  /**
   * Drops rows of `name` for which drop(row) is true; returns how many went. Only writes when
   * something went, so untouched tables stay as they are.
   */
  function removeRows(name, drop) {
    var rows = table(name);
    var kept = rows.filter(function (row) { return !drop(row); });
    var removed = rows.length - kept.length;
    if (removed) saveTable(name, kept);
    return removed;
  }

  /**
   * 완전 파기: removes the student and their class memberships, lessons, homework checks and personal
   * homework items, counseling notes (and their follow-up tasks), tasks, monthly reports, makeup
   * sessions, and the AI assistant messages/proposals that mention them. Returns row counts only.
   * data: { student_id, confirm_name } - confirm_name must equal the student's name.
   */
  function purgeStudent(data) {
    data = data || {};
    var student = ctx.requireStudent(data.student_id);
    var sid = LMS.toStr(student.student_id);
    if (LMS.toStr(data.confirm_name) !== LMS.toStr(student.name)) {
      throw new Error('학생 이름이 일치하지 않아 완전 파기하지 않았습니다.');
    }
    var mentions = mentioner(student);
    var mine = function (row) { return LMS.toStr(row.student_id) === sid; };
    var removed = {};

    var classes = table('Classes');
    var periodIds = {};
    table('StudentClasses').forEach(function (rel) {
      if (!mine(rel) || LMS.toStr(rel.status) !== '임시') return;
      var cls = LMS.findById(classes, 'class_id', rel.class_id);
      if (cls && LMS.toStr(cls.exam_period_id)) periodIds[LMS.toStr(cls.exam_period_id)] = true;
    });

    var personalItems = {};
    table('HomeworkItems').forEach(function (it) {
      if (mine(it)) personalItems[LMS.toStr(it.item_id)] = true;
    });

    removed.HomeworkChecks = removeRows('HomeworkChecks', function (c) {
      return mine(c) || personalItems[LMS.toStr(c.item_id)] === true;
    });
    removed.HomeworkItems = removeRows('HomeworkItems', mine);
    removed.Lessons = removeRows('Lessons', mine);
    removed.StudentClasses = removeRows('StudentClasses', mine);
    removed.CounselingNotes = removeRows('CounselingNotes', mine);
    removed.Tasks = removeRows('Tasks', mine);
    removed.MonthlyReports = removeRows('MonthlyReports', mine);
    removed.MakeupSessions = removeRows('MakeupSessions', mine);

    // AI assistant history: proposals that touch the student, the messages that mention them, and
    // chat titles that carry the name.
    var droppedProposals = {};
    removed.AgentProposals = removeRows('AgentProposals', function (p) {
      var hit = mentions([p.summary, p.calls, p.result]);
      if (hit) droppedProposals[LMS.toStr(p.proposal_id)] = true;
      return hit;
    });
    removed.AgentMessages = removeRows('AgentMessages', function (m) {
      return mentions(LMS.toStr(m.content)) || (LMS.toStr(m.proposal_id) && droppedProposals[LMS.toStr(m.proposal_id)] === true);
    });
    var convs = table('AgentConversations');
    var retitled = 0;
    convs.forEach(function (c) {
      if (mentions(LMS.toStr(c.title))) {
        c.title = '(삭제된 대화 제목)';
        retitled += 1;
      }
    });
    if (retitled) saveTable('AgentConversations', convs);
    removed.AgentConversations = retitled;

    removed.Students = removeRows('Students', function (s) { return LMS.toStr(s.student_id) === sid; });

    if (ctx.examPeriods && typeof ctx.examPeriods.recomputeResume === 'function') {
      Object.keys(periodIds).forEach(function (periodId) { ctx.examPeriods.recomputeResume(periodId); });
    }
    return { student_id: sid, removed: removed };
  }

  // Not exported: security tokens and counters. Everything else of the workspace is the teacher's data.
  var EXPORT_SKIP = { OAuthJti: true, OAuthGrants: true, AgentUsage: true, _Meta: true };

  /**
   * Every table of this workspace (rows as stored, in column order) for the teacher's own download.
   * Server-only and owner-only: lib/workspace-data.js checks the caller before running it.
   */
  function exportWorkspaceData() {
    var tables = {};
    Object.keys(LMS.TABLES).forEach(function (name) {
      if (EXPORT_SKIP[name]) return;
      tables[name] = table(name).map(function (row) {
        var out = {};
        LMS.TABLES[name].forEach(function (col) { out[col] = row[col] === undefined ? '' : row[col]; });
        return out;
      });
    });
    return { format_version: 1, schema_version: LMS.SCHEMA_VERSION, exported_at: ctx.now(), tables: tables };
  }

  return {
    purgeStudent: purgeStudent,
    exportWorkspaceData: exportWorkspaceData
  };
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = LMS;
}
