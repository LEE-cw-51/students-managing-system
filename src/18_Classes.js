/**
 * Classes and roster: create/update/close/delete and members on a date.
 * Assignment lifecycle hooks (endForClassClose, dropForClasses, syncExamPrep) stay on
 * createAssignments; examPeriods.forgetClass is called on delete.
 * Server-only: reads tables.
 */
var LMS = (typeof LMS !== 'undefined') ? LMS : {};
if (typeof module !== 'undefined' && module.exports && typeof require === 'function') {
  LMS = require('./00_Core.js');
}

/**
 * ctx: table, saveTable, now, nextIds, requireClass, assignments, examPeriods (forgetClass).
 * Callers run commands inside the service transaction.
 */
LMS.createClasses = function (ctx) {
  var table = ctx.table;
  var saveTable = ctx.saveTable;
  var assignments = ctx.assignments;

  function getClasses(filter) {
    filter = filter || {};
    return table('Classes').filter(function (c) {
      if (filter.status && LMS.toStr(c.status) !== filter.status) return false;
      if (filter.grade && LMS.toStr(c.grade) !== filter.grade) return false;
      return true;
    }).sort(function (a, b) {
      return LMS.toStr(a.class_name).localeCompare(LMS.toStr(b.class_name), 'ko');
    });
  }

  /** 반 구성원 on the date (today when blank). */
  function getClassRoster(classId, date) {
    ctx.requireClass(classId);
    return assignments.members(classId, date);
  }

  function getClass(classId) {
    var cls = ctx.requireClass(classId);
    var roster = getClassRoster(classId);
    return Object.assign({}, cls, {
      textbooks: LMS.classTextbooks(cls),
      curriculum: LMS.classCurriculum(cls),
      students: roster, student_count: roster.length
    });
  }

  function newUnitId_() {
    return ctx.nextIds(LMS.PREFIX.unit, 1)[0];
  }

  function newBookId_() {
    return ctx.nextIds(LMS.PREFIX.textbook, 1)[0];
  }

  /**
   * The textbook list this input asks for, as normalizeTextbooks returns it, or null when it asks for
   * no change. Callers often send the whole stored row back, so a field counts only when it differs.
   */
  function nextTextbooks_(row, data) {
    var stored = LMS.classTextbooks(row);
    var sent = function (key) { return data[key] !== undefined && data[key] !== null; };
    var listChanged = sent('textbooks') && !LMS.textbooksEqual(LMS.jsonList(data.textbooks), stored);
    var nameChanged = sent('textbook') && LMS.toStr(data.textbook) !== LMS.toStr(row.textbook);
    if (listChanged && nameChanged) throw new Error('교재 이름(textbook)과 교재 목록(textbooks)은 한 번에 하나만 바꿀 수 있습니다.');
    if (listChanged) return LMS.normalizeTextbooks(data.textbooks, stored, newBookId_);
    if (nameChanged) return LMS.normalizeTextbooks(LMS.replaceTextbook(stored, data.textbook, data.textbook_started_on), stored, newBookId_);
    return null;
  }

  function createClass(data) {
    data = data || {};
    // Compat/agent may pin exam_period_id without dates; fill from the period before validate.
    if (LMS.toStr(data.class_type) === '시험대비' && LMS.toStr(data.exam_period_id) &&
        (!LMS.isIsoDate(data.start_date) || !LMS.isIsoDate(data.end_date))) {
      if (!ctx.examPeriods || !ctx.examPeriods.find) throw new Error('시험대비 기간을 연결할 수 없습니다.');
      var pin = ctx.examPeriods.find(data.exam_period_id);
      if (!pin) throw new Error('시험대비 기간을 찾을 수 없습니다.');
      data = Object.assign({}, data, {
        start_date: LMS.toStr(data.start_date) || pin.start_date,
        end_date: LMS.toStr(data.end_date) || pin.end_date
      });
    }
    var input = LMS.validateClassInput(data, false);
    delete input.schedule_from_legacy;
    if (input.curriculum) input.curriculum = LMS.normalizeCurriculum(input.curriculum, newUnitId_);
    // 시험대비: pin an existing period (compat/agent) or findOrCreate from the class date range.
    if (LMS.toStr(input.class_type) === '시험대비') {
      if (!ctx.examPeriods || !ctx.examPeriods.findOrCreateForDates) {
        throw new Error('시험대비 기간을 연결할 수 없습니다.');
      }
      var pinned = LMS.toStr(data.exam_period_id);
      if (pinned) {
        if (!ctx.examPeriods.find || !ctx.examPeriods.find(pinned)) {
          throw new Error('시험대비 기간을 찾을 수 없습니다.');
        }
        input.exam_period_id = pinned;
      } else {
        var period = ctx.examPeriods.findOrCreateForDates(input.start_date, input.end_date, {
          school_year: input.school_year,
          semester: input.semester,
          exam_type: LMS.toStr(data.exam_type)
        });
        input.exam_period_id = LMS.toStr(period.exam_period_id);
      }
    }
    var startedOn = LMS.toStr(data.textbook_started_on);
    var firstBook = input.textbook ? [{ name: input.textbook, from: startedOn }] : [];
    var books = LMS.normalizeTextbooks(LMS.jsonList(data.textbooks).length ? data.textbooks : firstBook, [], newBookId_);
    if (input.curriculum) input.curriculum = LMS.linkUnits(input.curriculum, books.textbooks, books.ids);
    var id = ctx.nextIds('CLS', 1)[0];
    var ts = ctx.now();
    var row = Object.assign({}, input, LMS.textbookFields(books.textbooks), {
      class_id: id,
      textbooks: books.textbooks,
      created_at: ts,
      updated_at: ts
    });
    var rows = table('Classes');
    rows.push(row);
    saveTable('Classes', rows);
    return row;
  }

  function updateClass(data) {
    var input = LMS.validateClassInput(data, true);
    var rows = table('Classes');
    var row = LMS.findById(rows, 'class_id', input.class_id);
    if (!row) throw new Error('반 정보를 찾을 수 없습니다.');
    if (input.curriculum) input.curriculum = LMS.normalizeCurriculum(input.curriculum, newUnitId_);
    if (input.schedule_from_legacy) {
      // A legacy form re-sent the same weekday/time summary: keep per-day times.
      var prevSchedule = LMS.classSchedule(row);
      var prevSummary = LMS.scheduleSummary(prevSchedule);
      if (prevSummary.weekday === input.weekday &&
          prevSummary.start_time === input.start_time &&
          prevSummary.end_time === input.end_time) {
        input.schedule = prevSchedule;
      }
    }
    delete input.schedule_from_legacy;
    var prevType = LMS.toStr(row.class_type) || '정규';
    var nextType = LMS.toStr(input.class_type) || prevType;
    if (prevType === '시험대비' && nextType !== '시험대비') {
      throw new Error('시험대비 반의 종류는 바꿀 수 없습니다.');
    }
    var linkedPeriod = null;
    if (nextType === '시험대비') {
      var rangeStart = LMS.toStr(input.start_date) || LMS.toStr(row.start_date);
      var rangeEnd = LMS.toStr(input.end_date) || LMS.toStr(row.end_date);
      if (!LMS.isIsoDate(rangeStart) || !LMS.isIsoDate(rangeEnd)) {
        throw new Error('시험대비 시작일과 종료일을 입력해 주세요.');
      }
      if (!ctx.examPeriods || !ctx.examPeriods.findOrCreateForDates) {
        throw new Error('시험대비 기간을 연결할 수 없습니다.');
      }
      linkedPeriod = ctx.examPeriods.findOrCreateForDates(rangeStart, rangeEnd, {
        school_year: Object.prototype.hasOwnProperty.call(input, 'school_year') ? input.school_year : row.school_year,
        semester: Object.prototype.hasOwnProperty.call(input, 'semester') ? input.semester : row.semester,
        exam_type: LMS.toStr(data.exam_type)
      });
      input.exam_period_id = LMS.toStr(linkedPeriod.exam_period_id);
      input.start_date = rangeStart;
      input.end_date = rangeEnd;
      input.class_type = '시험대비';
    } else if (Object.prototype.hasOwnProperty.call(input, 'class_type')) {
      input.exam_period_id = '';
    }
    var closing = input.status === '종료' && LMS.toStr(row.status) !== '종료';
    var books = nextTextbooks_(row, data);
    var units = input.curriculum || (books ? LMS.classCurriculum(row) : null);
    var renamed = books ? LMS.renamedTextbooks(LMS.classTextbooks(row), books.textbooks) : {};
    var recordedBefore = ctx.sessionSync.recordedProgress(row.class_id);
    delete input.textbook;
    if (units) input.curriculum = LMS.linkUnits(units, books ? books.textbooks : LMS.classTextbooks(row), books && books.ids);
    if (books) Object.assign(input, LMS.textbookFields(books.textbooks), { textbooks: books.textbooks });
    Object.keys(input).forEach(function (k) {
      if (k === 'class_id') return;
      row[k] = input[k];
    });
    row.updated_at = ctx.now();
    saveTable('Classes', rows);
    if (nextType === '시험대비' && linkedPeriod && assignments.clampTempToClass) {
      assignments.clampTempToClass(row, linkedPeriod);
    }
    if (closing && LMS.toStr(row.class_type) !== '시험대비') assignments.endForClassClose(row.class_id);
    if (!Object.keys(renamed).length) return row;
    ctx.sessionSync.renameBooks(row.class_id, renamed, recordedBefore);
    ctx.homework.renameBooks(row.class_id, renamed);
    return LMS.findById(table('Classes'), 'class_id', row.class_id);
  }

  function closeClass(classId) {
    var cls = ctx.requireClass(classId);
    return updateClass(Object.assign({}, cls, { status: '종료' }));
  }

  /** Delete a class made by mistake (no lessons or homework checks), with its assignments and plans. */
  function deleteClass(classId) {
    var cls = ctx.requireClass(classId);
    var cid = LMS.toStr(cls.class_id);
    var mine = function (r) { return LMS.toStr(r.class_id) === cid; };
    var notMine = function (r) { return !mine(r); };
    var items = table('HomeworkItems');
    var itemIds = items.filter(mine).map(function (r) { return LMS.toStr(r.item_id); });
    var checks = table('HomeworkChecks');
    var used = table('Lessons').some(mine) ||
      checks.some(function (c) { return itemIds.indexOf(LMS.toStr(c.item_id)) !== -1; });
    if (used) throw new Error('수업 기록이 있는 반은 삭제할 수 없습니다. ‘정보 수정 > 상태: 종료’를 쓰세요.');
    var rels = table('StudentClasses');
    var source = rels.some(function (r) {
      return LMS.toStr(r.status) === '임시' && LMS.toStr(r.source_class_id) === cid && !mine(r);
    });
    if (source) throw new Error('시험대비 편성의 원래 반으로 쓰이는 반은 삭제할 수 없습니다. 시험대비 반에서 먼저 배정을 바꿔 주세요.');
    var changes = rels.filter(function (r) { return mine(r) && LMS.toStr(r.status) !== '임시'; }).map(function (r) {
      return { student_id: r.student_id, start: LMS.toStr(r.start_date), end: LMS.toStr(r.end_date) };
    });
    assignments.dropForClasses([cid]);
    saveTable('Classes', table('Classes').filter(notMine));
    saveTable('ClassSessions', table('ClassSessions').filter(notMine));
    saveTable('ClassSessionNotices', table('ClassSessionNotices').filter(notMine));
    saveTable('HomeworkItems', items.filter(notMine));
    saveTable('HomeworkChecks', checks.filter(function (c) { return itemIds.indexOf(LMS.toStr(c.item_id)) === -1; }));
    saveTable('ClassPlans', table('ClassPlans').filter(notMine));
    saveTable('PlanDrafts', table('PlanDrafts').filter(notMine));
    saveTable('MakeupSessions', table('MakeupSessions').filter(notMine));
    var ts = ctx.now();
    var taskRows = table('Tasks');
    taskRows.forEach(function (t) {
      if (!mine(t)) return;
      t.class_id = '';
      t.updated_at = ts;
    });
    saveTable('Tasks', taskRows);
    ctx.examPeriods.forgetClass(cls);
    if (LMS.toStr(cls.class_type) !== '시험대비') assignments.syncExamPrep(changes);
    return true;
  }

  return {
    getClasses: getClasses,
    getClass: getClass,
    createClass: createClass,
    updateClass: updateClass,
    closeClass: closeClass,
    deleteClass: deleteClass,
    getClassRoster: getClassRoster
  };
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = LMS;
}
