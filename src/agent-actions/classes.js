/**
 * AI write actions: classes. Definition shape: src/08_AgentActions.js.
 */
var LMS = (typeof LMS !== 'undefined') ? LMS : {};
if (typeof module !== 'undefined' && module.exports && typeof require === 'function') {
  LMS = require('../00_Core.js');
}

var CLASS_ID = LMS.AGENT_PARAM.classId;
var DATE = LMS.AGENT_PARAM.date;

var CLASS_PARAMS = {
  class_name: { type: 'string', description: '반 이름 (예: 중2 A반)' },
  grade: { type: 'string', enum: LMS.GRADE_OPTIONS, description: '학년' },
  school_year: { type: 'string', description: '학년도 (예: 2026)' },
  semester: { type: 'string', enum: ['1', '2'], description: '학기' },
  teacher: { type: 'string', description: '담당 강사' },
  textbook: { type: 'string', description: '교재 이름 (한 권만 쓰는 반)' },
  textbooks: {
    type: 'array',
    description: '교재 전체 목록 (여러 권을 쓰거나, 이름·기간을 고칠 때. textbook 대신 씀). 목록에 없는 기존 교재는 지워지므로 list_classes의 textbooks를 그대로 가져와 바꿀 곳만 고칩니다.',
    items: {
      type: 'object',
      properties: {
        book_id: { type: 'string', description: '기존 교재면 그 book_id, 새 교재면 비움' },
        name: { type: 'string', description: '교재 이름' },
        from: DATE('시작일 (모르면 비움)'),
        to: DATE('끝낸 날 (사용 중이면 비움)')
      },
      required: ['name']
    }
  },
  weekday: { type: 'string', description: '수업 요일, /로 구분 (예: 월/수)' },
  start_time: { type: 'string', description: '시작 시간 (HH:MM)' },
  end_time: { type: 'string', description: '종료 시간 (HH:MM)' },
  memo: { type: 'string', description: '메모' }
};

var CLS_FIELDS_ = [
  'class_name', 'grade', 'school_year', 'semester', 'teacher', 'textbook', 'weekday', 'start_time', 'end_time',
  'current_progress', 'class_homework', 'memo'
];
var CLS_SCHEDULE_FIELDS_ = ['weekday', 'start_time', 'end_time'];
var CLS_FIELD_LABELS_ = {
  class_name: '반 이름', grade: '학년', school_year: '학년도', semester: '학기', teacher: '담당', textbook: '교재',
  weekday: '요일', start_time: '시작', end_time: '종료', current_progress: '현재 진도', class_homework: '기본 숙제', memo: '메모'
};

function clsStr_(v) {
  return LMS.toStr(v);
}

function clsShort_(v) {
  var s = clsStr_(v).replace(/\s+/g, ' ');
  return s.length > 40 ? s.slice(0, 40) + '…' : s;
}

function clsRow_(svc, id) {
  var c = LMS.findById(svc.table('Classes'), 'class_id', clsStr_(id));
  if (!c) throw new Error('반(' + (clsStr_(id) || '없음') + ')을 찾을 수 없습니다. list_classes로 class_id를 확인해 주세요.');
  return c;
}

function clsPick_(args, keys) {
  var out = {};
  (keys || CLS_FIELDS_).forEach(function (k) {
    if (args[k] !== undefined && args[k] !== null) out[k] = clsStr_(args[k]);
  });
  return out;
}

function clsMine_(classId) {
  return function (r) { return clsStr_(r.class_id) === clsStr_(classId); };
}

function clsHas_(args, k) {
  return args[k] !== undefined && args[k] !== null;
}

/**
 * The per-day schedule the update asks for, or null when it leaves the schedule alone.
 * `schedule` replaces it as given. weekday / start_time / end_time patch the stored slots:
 * kept days keep their own times, and a time applies to every day only when all days share
 * one time. On a class whose days differ, a time (or a new day) needs the full `schedule`.
 */
function clsNextSchedule_(cls, args) {
  if (clsHas_(args, 'schedule')) return LMS.normalizeSchedule(args.schedule);
  if (!CLS_SCHEDULE_FIELDS_.some(function (k) { return clsHas_(args, k); })) return null;
  var prev = LMS.classSchedule(cls);
  var uniform = prev.every(function (s) { return clsStr_(s.start) === clsStr_(prev[0].start) && clsStr_(s.end) === clsStr_(prev[0].end); });
  var summary = LMS.scheduleSummary(prev);
  var weekday = clsHas_(args, 'weekday') ? clsStr_(args.weekday) : summary.weekday;
  var days = LMS.parseClassWeekdays(weekday);
  if (clsHas_(args, 'weekday') && !days.length) throw new Error('요일이 올바르지 않습니다: ' + weekday);
  var perDay = '요일마다 시간이 다른 반입니다(' + LMS.scheduleLabel(prev) + '). ';
  if (clsHas_(args, 'start_time') || clsHas_(args, 'end_time')) {
    if (!uniform) throw new Error(perDay + '시간을 바꾸려면 schedule에 요일별 시작·종료 시간을 모두 넣어 주세요.');
    var start = clsHas_(args, 'start_time') ? args.start_time : summary.start_time;
    var end = clsHas_(args, 'end_time') ? args.end_time : summary.end_time;
    return LMS.normalizeSchedule(LMS.scheduleFromLegacy(weekday, start, end));
  }
  return LMS.normalizeSchedule(days.map(function (day) {
    var slot = prev.filter(function (s) { return s.day === day; })[0];
    if (slot) return slot;
    if (!uniform) throw new Error(perDay + day + '요일을 더하려면 schedule에 요일별 시작·종료 시간을 모두 넣어 주세요.');
    return { day: day, start: summary.start_time, end: summary.end_time };
  }));
}

function clsScheduleKey_(list) {
  return JSON.stringify((list || []).map(function (s) { return [clsStr_(s.day), clsStr_(s.start), clsStr_(s.end)]; }));
}

/** Ids are left out: new books only get theirs on save. */
function clsBookKey_(list) {
  return JSON.stringify((list || []).map(function (b) { return [clsStr_(b.name), clsStr_(b.from), clsStr_(b.to)]; }));
}

/** Update input for updateClass: the stored row with the changes; schedule (if any) wins over weekday/time. */
function clsMerged_(cls, changes, schedule) {
  var data = Object.assign({}, cls, changes);
  CLS_SCHEDULE_FIELDS_.forEach(function (k) { data[k] = cls[k]; });
  if (schedule) data.schedule = schedule;
  return data;
}

/** The textbook list a proposal asks for; a book_id the class does not have is a mistake, not a new book. */
function clsBooks_(list, stored) {
  LMS.jsonList(list).forEach(function (b) {
    var id = clsStr_(b && b.book_id);
    if (id && !stored.some(function (s) { return s.book_id === id; })) {
      throw new Error('교재(' + id + ')를 찾을 수 없습니다. list_classes로 book_id를 확인하고, 새 교재는 book_id를 비워 주세요.');
    }
  });
  return LMS.normalizeTextbooks(list, stored).textbooks;
}

function clsNames_(names) {
  return names.length > 10 ? names.slice(0, 10).join(', ') + ' 외 ' + (names.length - 10) + '명' : names.join(', ');
}

var actions = {
  create_class: {
    label: '반 추가',
    progress: '반 추가 준비 중',
    description: '새 정규 반을 만듭니다(운영 상태). 요일과 시간은 weekday(예: 월/수)와 start_time, end_time으로 넣습니다. 같은 이름 반이 있는지 list_classes로 먼저 확인합니다. 시험대비 반은 시험 화면에서 만듭니다.',
    destructive: false,
    parameters: { type: 'object', properties: Object.assign({}, CLASS_PARAMS), required: ['class_name', 'weekday', 'start_time', 'end_time'] },
    preview: function (svc, args) {
      args = args || {};
      // Only what the tool offers: a field outside its parameters would be saved without the card naming it.
      var fields = clsPick_(args, CLS_FIELDS_.filter(function (k) { return Object.prototype.hasOwnProperty.call(CLASS_PARAMS, k); }));
      fields.class_type = '정규';
      fields.status = '운영';
      var input = LMS.validateClassInput(fields, false);
      if (clsHas_(args, 'textbooks')) fields.textbooks = clsBooks_(args.textbooks, []);
      var bookNames = fields.textbooks ? LMS.textbookFields(fields.textbooks).textbook : input.textbook;
      var same = svc.table('Classes').filter(function (c) { return clsStr_(c.class_name) === input.class_name && clsStr_(c.status) === '운영'; });
      var label = LMS.scheduleLabel(input.schedule);
      return {
        args: fields,
        target: { class_name: input.class_name },
        before: '',
        after: input.class_name,
        text: '반 추가: 「' + input.class_name + '」 (' + [input.grade, label || '시간표 없음', input.teacher ? '담당 ' + input.teacher : '', bookNames ? '교재 ' + bookNames : ''].filter(Boolean).join(', ') + ')' +
          (same.length ? ' ※ 같은 이름의 운영 중인 반이 이미 있습니다(' + same.map(function (c) { return c.class_id; }).join(', ') + ')' : '')
      };
    },
    run: function (svc, args) {
      return svc.api.createClass(args);
    },
    verify: function (svc, args, ran) {
      var row = ran && ran.class_id ? LMS.findById(svc.table('Classes'), 'class_id', ran.class_id) : null;
      return { ok: !!row && clsStr_(row.class_name) === clsStr_(args.class_name), after: row ? row.class_id : '' };
    }
  },

  update_class: {
    label: '반 정보 수정',
    progress: '반 정보 수정 준비 중',
    description: '반 정보(이름·학년·담당·교재·요일·시간·현재 진도·기본 숙제·메모)를 고칩니다. 바꿀 항목만 넣습니다. ' +
      '시간표는 요일마다 시간이 따로 저장됩니다. weekday만 바꾸면 남는 요일은 원래 시간을 그대로 두고, start_time·end_time은 모든 요일 시간이 같은 반에서만 쓸 수 있습니다. ' +
      '요일마다 시간이 다른 반(예: 화 18:00-20:00, 목 19:00-21:00)의 시간을 바꾸거나 새 요일을 더할 때는 schedule에 모든 요일의 시간을 넣습니다(weekday·시간 대신). ' +
      '교재(textbook)를 바꾸거나 비울 때는 textbook_started_on이 필수입니다(날짜를 모르면 강사에게 묻습니다). 여러 권을 쓰는 반이거나 교재 이름·기간만 고칠 때는 textbooks로 전체 목록을 넣습니다. ' +
      '반 종료는 close_class를 씁니다. class_id는 list_classes로 찾습니다.',
    parameters: {
      type: 'object',
      properties: Object.assign({ class_id: CLASS_ID }, CLASS_PARAMS, {
        schedule: {
          type: 'array',
          description: '요일별 시간표 전체 (넣으면 weekday·start_time·end_time 대신 이것으로 바꿈)',
          items: {
            type: 'object',
            properties: {
              day: { type: 'string', enum: LMS.WEEKDAYS, description: '요일' },
              start: { type: 'string', description: '시작 시간 (HH:MM)' },
              end: { type: 'string', description: '종료 시간 (HH:MM)' }
            },
            required: ['day', 'start', 'end']
          }
        },
        textbook_started_on: DATE('교재를 바꾸면 필수. 새 교재면 그 교재 시작일(이전 교재는 전날까지), 교재를 비우면(textbook "") 이전 교재를 끝내는 날(그날까지 사용)'),
        current_progress: { type: 'string', description: '현재 진도' },
        class_homework: { type: 'string', description: '기본 숙제' }
      }),
      required: ['class_id']
    },
    preview: function (svc, args) {
      args = args || {};
      var cls = clsRow_(svc, args.class_id);
      var changes = clsPick_(args);
      if (args.textbook !== undefined && args.textbook_started_on) changes.textbook_started_on = clsStr_(args.textbook_started_on);
      var schedule = clsNextSchedule_(cls, args);
      var input = LMS.validateClassInput(clsMerged_(cls, changes, schedule), true);
      var diff = [];
      var details = [];
      var out = { class_id: cls.class_id };
      CLS_FIELDS_.forEach(function (k) {
        if (changes[k] === undefined || CLS_SCHEDULE_FIELDS_.indexOf(k) !== -1) return;
        var next = clsStr_(input[k]);
        if (clsStr_(cls[k]) === next) return;
        out[k] = next;
        details.push({ label: CLS_FIELD_LABELS_[k], before: clsStr_(cls[k]), after: next });
        diff.push(CLS_FIELD_LABELS_[k] + ' ' + (clsShort_(cls[k]) || '없음') + ' → ' + (clsShort_(next) || '없음'));
      });
      var prevSchedule = LMS.classSchedule(cls);
      if (schedule && clsScheduleKey_(input.schedule) !== clsScheduleKey_(prevSchedule)) {
        // The proposal carries the whole per-day schedule, so approval never re-derives it.
        out.schedule = input.schedule;
        diff.push('시간표 ' + (LMS.scheduleLabel(prevSchedule) || '없음') + ' → ' + (LMS.scheduleLabel(input.schedule) || '없음'));
      }
      var stored = LMS.classTextbooks(cls);
      if (clsHas_(args, 'textbooks')) {
        if (out.textbook !== undefined) throw new Error('textbook과 textbooks는 한 번에 하나만 넣어 주세요.');
        var books = clsBooks_(args.textbooks, stored);
        if (!LMS.textbooksEqual(books, stored)) {
          out.textbooks = books;
          diff = diff.concat(LMS.textbookChanges(stored, books));
          var loose = LMS.classCurriculum(cls).filter(function (u) {
            return u.book_id && !books.some(function (b) { return b.book_id === u.book_id; });
          }).length;
          if (loose) diff.push('단원 ' + loose + '개가 교재 미지정이 됨');
        }
      }
      if (!diff.length) throw new Error('바뀌는 내용이 없습니다. 바꿀 항목과 새 값을 입력해 주세요.');
      if (out.textbook !== undefined) {
        // Same check as the save, so a missing or too-early date fails here, not on approval.
        LMS.replaceTextbook(stored, out.textbook, changes.textbook_started_on);
        out.textbook_started_on = changes.textbook_started_on;
        diff.push((out.textbook ? '새 교재 시작일 ' : '교재 끝내는 날 ') + out.textbook_started_on);
      }
      return {
        args: out,
        target: { class_id: cls.class_id, class_name: clsStr_(cls.class_name) },
        before: diff.join(', '),
        after: '',
        text: '반 「' + cls.class_name + '」 정보 수정: ' + diff.join(', '),
        details: details
      };
    },
    run: function (svc, args) {
      var cls = clsRow_(svc, args.class_id);
      return svc.api.updateClass(clsMerged_(cls, args, args.schedule ? LMS.normalizeSchedule(args.schedule) : null));
    },
    verify: function (svc, args) {
      var row = LMS.findById(svc.table('Classes'), 'class_id', args.class_id);
      var ok = !!row && CLS_FIELDS_.every(function (k) { return args[k] === undefined || clsStr_(row[k]) === clsStr_(args[k]); }) &&
        (!args.textbooks || clsBookKey_(LMS.classTextbooks(row)) === clsBookKey_(args.textbooks)) &&
        (!args.schedule || clsScheduleKey_(LMS.classSchedule(row)) === clsScheduleKey_(LMS.normalizeSchedule(args.schedule)));
      return { ok: ok, after: row ? clsStr_(row.class_name) : '' };
    }
  },

  close_class: {
    label: '반 종료',
    progress: '반 종료 준비 중',
    description: '반을 종료합니다. 정규 반이면 현재 배정된 학생들의 배정이 모두 끝나고, 수업 기록은 남습니다. class_id는 list_classes로 찾습니다.',
    parameters: { type: 'object', properties: { class_id: CLASS_ID }, required: ['class_id'] },
    preview: function (svc, args) {
      var cls = clsRow_(svc, args && args.class_id);
      if (clsStr_(cls.status) === '종료') throw new Error('반 「' + cls.class_name + '」은(는) 이미 종료되었습니다.');
      var members = svc.assignments.openRegularInClass(cls.class_id);
      var names = members.map(function (r) { return LMS.agentStudentName(svc.table, r.student_id); });
      var exam = clsStr_(cls.class_type) === '시험대비';
      return {
        args: { class_id: cls.class_id },
        target: { class_id: cls.class_id, class_name: clsStr_(cls.class_name) },
        before: '운영',
        after: '종료',
        text: '반 「' + cls.class_name + '」 종료' + (exam ? ' (시험대비 반: 배정은 그대로 둠)' :
          (members.length ? ': 현재 배정 학생 ' + members.length + '명(' + clsNames_(names) + ') 배정 종료, 기록은 남음' : ': 현재 배정 학생 없음'))
      };
    },
    run: function (svc, args) {
      return svc.api.closeClass(args.class_id);
    },
    verify: function (svc, args) {
      var row = LMS.findById(svc.table('Classes'), 'class_id', args.class_id);
      var after = row ? clsStr_(row.status) : '';
      return { ok: after === '종료', after: after };
    }
  },

  delete_class: {
    label: '반 삭제',
    progress: '반 삭제 준비 중',
    description: '잘못 만든 반을 지웁니다. 학생 배정·진도 계획·숙제 항목·보강도 함께 지워지고 되돌릴 수 없습니다. 수업 기록이나 숙제 체크가 있는 반은 지울 수 없으니 close_class를 씁니다. 실행 전 영향 범위를 강사에게 확인합니다.',
    parameters: { type: 'object', properties: { class_id: CLASS_ID }, required: ['class_id'] },
    preview: function (svc, args) {
      var cls = clsRow_(svc, args && args.class_id);
      var cid = clsStr_(cls.class_id);
      var mine = clsMine_(cid);
      var lessons = svc.table('Lessons').filter(mine).length;
      var items = svc.table('HomeworkItems').filter(mine);
      var itemIds = {};
      items.forEach(function (it) { itemIds[clsStr_(it.item_id)] = true; });
      var checks = svc.table('HomeworkChecks').filter(function (c) { return itemIds[clsStr_(c.item_id)]; }).length;
      if (lessons || checks) {
        throw new Error('반 「' + cls.class_name + '」에 수업 기록 ' + lessons + '건, 숙제 체크 ' + checks + '건이 있어 삭제할 수 없습니다. close_class(종료)를 써 주세요.');
      }
      var rels = svc.table('StudentClasses');
      var source = rels.some(function (r) { return clsStr_(r.status) === '임시' && clsStr_(r.source_class_id) === cid && !mine(r); });
      if (source) throw new Error('시험대비 편성의 원래 반으로 쓰이는 반은 삭제할 수 없습니다. 시험대비 기간에서 먼저 배정을 바꿔 주세요.');
      var relCount = rels.filter(mine).length;
      var parts = [
        ['학생 배정', relCount],
        ['진도 계획', svc.table('ClassPlans').filter(mine).length],
        ['반 수업 기록', svc.table('ClassSessions').filter(mine).length],
        ['숙제 항목', items.length],
        ['보강', svc.table('MakeupSessions').filter(mine).length]
      ].filter(function (p) { return p[1]; }).map(function (p) { return p[0] + ' ' + p[1] + '건'; });
      var tasks = svc.table('Tasks').filter(mine).length;
      return {
        args: { class_id: cid },
        target: { class_id: cid, class_name: clsStr_(cls.class_name) },
        before: clsStr_(cls.class_name),
        after: '',
        text: '반 「' + cls.class_name + '」 삭제' + (parts.length ? ': ' + parts.join(', ') + ' 함께 삭제' : ' (딸린 기록 없음)') +
          (tasks ? ' · 할 일 ' + tasks + '건은 반 연결만 해제' : '') + ' · 되돌릴 수 없습니다'
      };
    },
    run: function (svc, args) {
      return svc.api.deleteClass(args.class_id);
    },
    verify: function (svc, args) {
      return { ok: !LMS.findById(svc.table('Classes'), 'class_id', args.class_id), after: '' };
    }
  },

  cancel_class_date: {
    label: '휴강 지정',
    progress: '휴강 지정 준비 중',
    description: '반의 하루 수업을 휴강으로 지정합니다. 그 반의 수업일이어야 하고, 이미 수업 기록이 있는 날은 안 됩니다. class_id는 list_classes, 수업일은 get_today_board로 확인합니다.',
    parameters: {
      type: 'object',
      properties: { class_id: CLASS_ID, date: DATE('휴강할 날짜'), reason: { type: 'string', description: '사유 (선택)' } },
      required: ['class_id', 'date']
    },
    preview: function (svc, args) {
      args = args || {};
      var cls = clsRow_(svc, args.class_id);
      var date = clsStr_(args.date);
      if (!LMS.isIsoDate(date)) throw new Error('휴강할 날짜를 YYYY-MM-DD로 입력해 주세요.');
      if (LMS.classCancellationOn(cls, date)) throw new Error('이미 휴강으로 지정된 날입니다.');
      if (!LMS.classMeetsOnDate(cls, date, svc.table('ExamPeriods'))) throw new Error(date + '(' + LMS.weekdayName(date) + ')은 반 「' + cls.class_name + '」의 수업일이 아닙니다.');
      var mine = clsMine_(cls.class_id);
      var onDate = function (r) { return mine(r) && clsStr_(r.lesson_date) === date; };
      if (svc.table('Lessons').some(onDate) || svc.table('ClassSessions').some(onDate)) {
        throw new Error('이미 수업 기록이 있는 날은 휴강할 수 없습니다. 기록을 먼저 지워 주세요.');
      }
      var reason = LMS.clipText(args.reason, 200);
      var count = svc.api.getClassRoster(cls.class_id, date).length;
      var plan = svc.table('ClassPlans').filter(function (p) {
        return mine(p) && clsStr_(p.period_type) === '일간' && clsStr_(p.period_key) === date;
      })[0];
      return {
        args: { class_id: cls.class_id, date: date, reason: reason },
        target: { class_id: cls.class_id, class_name: clsStr_(cls.class_name), date: date },
        before: '수업',
        after: '휴강',
        text: '반 「' + cls.class_name + '」 ' + date + '(' + LMS.weekdayName(date) + ') 휴강 지정' + (reason ? ' (사유: ' + reason + ')' : '') +
          ' · 학생 ' + count + '명' + (plan ? ' · 그날 진도 계획 「' + clsShort_(plan.title || plan.content) + '」 있음' : '')
      };
    },
    run: function (svc, args) {
      return svc.api.cancelClassDate(args);
    },
    verify: function (svc, args) {
      var row = LMS.findById(svc.table('Classes'), 'class_id', args.class_id);
      var ok = !!row && !!LMS.classCancellationOn(row, args.date);
      return { ok: ok, after: ok ? '휴강' : '' };
    }
  }
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = actions;
}
