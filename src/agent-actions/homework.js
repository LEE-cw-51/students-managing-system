/**
 * AI write actions: homework (class checklist, personal items, checks). Definition shape:
 * src/08_AgentActions.js.
 */
var LMS = (typeof LMS !== 'undefined') ? LMS : {};
if (typeof module !== 'undefined' && module.exports && typeof require === 'function') {
  LMS = require('../00_Core.js');
  require('../27_HomeworkItems.js');
}

var STUDENT_ID = LMS.AGENT_PARAM.studentId;
var CLASS_ID = LMS.AGENT_PARAM.classId;
var DATE = LMS.AGENT_PARAM.date;
var TITLES = { type: 'array', maxItems: LMS.AGENT_BATCH_MAX, items: { type: 'string' }, description: '숙제 항목 제목 목록 (순서대로). 교재를 정하려면 items를 씁니다.' };
var ITEMS = {
  type: 'array',
  maxItems: LMS.AGENT_BATCH_MAX,
  description: '교재별 숙제 목록 (순서대로, titles 대신). 교재 이름은 제목 앞에 자동으로 붙으니 text에 적지 않습니다.',
  items: {
    type: 'object',
    properties: {
      book_id: { type: 'string', description: '교재 ID (list_classes의 textbooks). 교재 외 숙제면 빈 값' },
      text: { type: 'string', description: '숙제 내용. 예: 80~83쪽' }
    },
    required: ['book_id', 'text']
  }
};

function hwStr_(v) {
  return LMS.toStr(v);
}

function hwClass_(svc, id) {
  var c = LMS.findById(svc.table('Classes'), 'class_id', hwStr_(id));
  if (!c) throw new Error('반(' + (hwStr_(id) || '없음') + ')을 찾을 수 없습니다. list_classes로 class_id를 확인해 주세요.');
  return c;
}

function hwStudent_(svc, id) {
  var s = LMS.findById(svc.table('Students'), 'student_id', hwStr_(id));
  if (!s) throw new Error('학생(' + (hwStr_(id) || '없음') + ')을 찾을 수 없습니다. search_students로 student_id를 확인해 주세요.');
  return s;
}

function hwDate_(v, label) {
  var d = hwStr_(v);
  if (!LMS.isIsoDate(d)) throw new Error((label || '숙제 낸 날') + '을(를) YYYY-MM-DD로 입력해 주세요.');
  return d;
}

/** The sent list (items or titles) with textbooks and titles settled as the save does, or null when neither was sent. */
function hwLines_(svc, cls, date, args) {
  if (Array.isArray(args.items) && Array.isArray(args.titles)) throw new Error('숙제 목록은 items와 titles 중 하나만 넣어 주세요.');
  var list = Array.isArray(args.items) ? args.items : args.titles;
  if (!Array.isArray(list)) return null;
  var stored = hwStored_(svc, date, hwStr_(cls.class_id));
  return LMS.resolveHomeworkItems(list, LMS.homeworkBooks(LMS.classTextbooks(cls), stored), stored);
}

function hwStored_(svc, date, classId) {
  return svc.table('HomeworkItems').filter(function (r) {
    return hwStr_(r.lesson_date) === date && hwStr_(r.class_id) === classId;
  });
}

function hwOwned_(svc, date, classId, studentId) {
  return LMS.sortHomeworkRows(hwStored_(svc, date, classId).filter(function (r) { return hwStr_(r.student_id) === hwStr_(studentId); }));
}

/** What the proposal keeps: the textbook and text of each line. */
function hwItemArgs_(lines) {
  return lines.map(function (l) { return { book_id: l.book_id, text: l.text }; });
}

function hwTitleOf_(it) {
  return hwStr_(it.title);
}

/** Same lines in the same order, textbook included. */
function hwSameLines_(rows, lines) {
  var key = function (it) { var b = LMS.homeworkItemBook(it); return b.book_id + '|' + b.text; };
  return hwSameList_(rows.map(key), lines.map(key));
}

function hwList_(titles) {
  return titles.length ? '[' + titles.join(' / ') + ']' : '없음';
}

function hwSameList_(a, b) {
  return a.length === b.length && a.every(function (t, i) { return t === b[i]; });
}

/** Checks dropped when the owner's stored items are replaced by `lines` (same row matching as the save). */
function hwDroppedChecks_(svc, date, classId, studentId, lines) {
  var removed = LMS.matchHomeworkRows(hwOwned_(svc, date, classId, studentId), lines).removed.map(function (r) { return hwStr_(r.item_id); });
  return svc.table('HomeworkChecks').filter(function (c) { return removed.indexOf(hwStr_(c.item_id)) !== -1; }).length;
}

function hwLessonRow_(svc, date, classId, studentId) {
  var key = LMS.lessonKey(date, studentId, classId);
  return svc.table('Lessons').filter(function (r) { return LMS.lessonKey(r.lesson_date, r.student_id, r.class_id) === key; })[0] || null;
}

/** The item a check points at: item_id, else the title among the student's items, else index into class items. */
function hwFindItem_(svc, items, date, classId, studentId, check) {
  var id = hwStr_(check.item_id);
  if (id) return items.filter(function (it) { return hwStr_(it.item_id) === id; })[0] || null;
  var title = hwStr_(check.title);
  if (title) {
    var row = hwLessonRow_(svc, date, classId, studentId);
    var same = LMS.homeworkItemsForStudent(items, studentId, row && row.homework_replace_class).filter(function (it) {
      return hwStr_(it.title) === title;
    });
    if (same.length > 1) throw new Error('같은 제목의 숙제가 여러 개입니다: ' + title + '. get_homework_status의 item_id로 골라 주세요.');
    return same[0] || null;
  }
  if (check.index !== undefined && check.index !== null && check.index !== '') {
    return items.filter(LMS.isClassHomeworkItem)[Number(check.index)] || null;
  }
  return null;
}

var actions = {
  save_session_homework: {
    label: '반 숙제',
    progress: '반 숙제 준비 중',
    description: '반이 그날 낸 숙제 목록(체크리스트)을 통째로 바꿉니다. 빠지는 항목의 숙제 체크는 지워지고, 빈 목록이면 그날 반 숙제가 모두 지워집니다. 교재를 쓰는 반이면 items로 교재마다 나눠 적고, 교재와 상관없는 숙제는 book_id를 비웁니다. 지금 목록은 get_homework_status로 확인하고, class_id는 list_classes로 찾습니다.',
    parameters: {
      type: 'object',
      properties: { class_id: CLASS_ID, lesson_date: DATE('숙제를 낸 수업일'), items: ITEMS, titles: TITLES },
      required: ['class_id', 'lesson_date']
    },
    limits: { items: '개', titles: '개' },
    preview: function (svc, args) {
      args = args || {};
      var cls = hwClass_(svc, args.class_id);
      var date = hwDate_(args.lesson_date);
      var cid = hwStr_(cls.class_id);
      var lines = hwLines_(svc, cls, date, args);
      if (!lines) throw new Error('items나 titles에 숙제 목록을 넣어 주세요(빈 목록이면 그날 반 숙제를 모두 지웁니다).');
      var rows = svc.api.getSessionHomework(date, cid).class_items;
      if (hwSameLines_(rows, lines)) throw new Error('지금 반 숙제와 같습니다.');
      var before = hwList_(rows.map(hwTitleOf_));
      var after = hwList_(lines.map(hwTitleOf_));
      var dropped = hwDroppedChecks_(svc, date, cid, '', lines);
      return {
        args: { class_id: cls.class_id, lesson_date: date, items: hwItemArgs_(lines) },
        target: { class_id: cls.class_id, class_name: hwStr_(cls.class_name), date: date },
        before: before,
        after: after,
        text: cls.class_name + ' ' + date + ' 반 숙제: ' + before + ' → ' + after +
          (dropped ? ' · 빠지는 항목의 숙제 체크 ' + dropped + '건 삭제' : '') + ' · 그날 학생 기록의 숙제 칸도 바뀜'
      };
    },
    run: function (svc, args) {
      return svc.api.saveSessionHomework({ lesson_date: args.lesson_date, class_id: args.class_id, items: args.items });
    },
    verify: function (svc, args) {
      var stored = hwOwned_(svc, args.lesson_date, args.class_id, '');
      return { ok: hwSameLines_(stored, args.items), after: hwList_(stored.map(hwTitleOf_)) };
    }
  },

  save_homework_checks: {
    label: '숙제 체크',
    progress: '숙제 체크 준비 중',
    description: '학생별 숙제 이행 등급(A 잘함, B 보통, C 미흡(안 한 숙제 포함))을 기록합니다. lesson_date는 숙제를 낸 날이고, 항목은 그날 숙제의 item_id나 제목(title)으로 고릅니다(get_homework_status로 확인). status를 비우면 체크를 지웁니다. 확인한 수업일 학생 기록의 과제 등급도 다시 계산됩니다.',
    parameters: {
      type: 'object',
      properties: {
        class_id: CLASS_ID,
        lesson_date: DATE('숙제를 낸 수업일'),
        check_date: DATE('숙제를 확인한 수업일 (선택, 비우면 다음 수업일)'),
        checks: {
          type: 'array',
          maxItems: LMS.AGENT_CHECKS_MAX,
          description: '체크 목록',
          items: {
            type: 'object',
            properties: {
              student_id: STUDENT_ID,
              item_id: { type: 'string', description: '숙제 항목 ID (있으면 title보다 먼저 씀)' },
              title: { type: 'string', description: '숙제 항목 제목. 교재 숙제는 「교재 이름: 내용」' },
              status: { type: 'string', enum: LMS.ASSIGNMENT.concat(''), description: '이행 등급: A 잘함, B 보통, C 미흡(안 한 숙제 포함) (빈 값이면 체크 삭제)' }
            },
            required: ['student_id', 'status']
          }
        }
      },
      required: ['class_id', 'lesson_date', 'checks']
    },
    limits: { checks: '건' },
    preview: function (svc, args) {
      args = args || {};
      var cls = hwClass_(svc, args.class_id);
      var cid = hwStr_(cls.class_id);
      var date = hwDate_(args.lesson_date);
      var checkDate = hwStr_(args.check_date);
      if (checkDate && !LMS.isIsoDate(checkDate)) throw new Error('확인일을 YYYY-MM-DD로 입력해 주세요.');
      var session = svc.api.getSessionHomework(date, cid);
      if (!session.items.length) throw new Error(cls.class_name + ' ' + date + '에 낸 숙제 항목이 없습니다. 숙제 낸 날(lesson_date)을 확인하거나 save_session_homework로 먼저 정해 주세요.');
      var list = Array.isArray(args.checks) ? args.checks : [];
      if (!list.length) throw new Error('체크할 항목(checks)을 하나 이상 넣어 주세요.');
      var lines = [];
      var checks = list.map(function (c) {
        c = c || {};
        var student = hwStudent_(svc, c.student_id);
        var item = hwFindItem_(svc, session.items, date, cid, student.student_id, c);
        if (!item) throw new Error(student.name + ': 숙제 항목(' + (hwStr_(c.title) || hwStr_(c.item_id) || c.index) + ')을 찾을 수 없습니다. 그날 숙제: ' + hwList_(session.items.map(function (it) { return it.title; })));
        var owner = hwStr_(item.student_id);
        if (owner && owner !== hwStr_(student.student_id)) throw new Error('다른 학생의 개인 숙제는 확인할 수 없습니다.');
        var raw = hwStr_(c.status);
        var status = raw ? LMS.homeworkGrade(raw) : '';
        if (raw && !status) throw new Error('숙제 등급은 A, B, C 중 하나입니다.');
        var prev = item.item_id ? session.checks.filter(function (k) {
          return hwStr_(k.item_id) === hwStr_(item.item_id) && hwStr_(k.student_id) === hwStr_(student.student_id);
        })[0] : null;
        lines.push(student.name + ' 「' + item.title + '」 ' + (prev ? prev.status : '미확인') + ' → ' + (status || '미확인'));
        var out = { student_id: student.student_id, title: hwStr_(item.title), status: status };
        if (item.item_id) out.item_id = hwStr_(item.item_id);
        return out;
      });
      var out = { class_id: cid, lesson_date: date, checks: checks };
      if (checkDate) out.check_date = checkDate;
      return {
        args: out,
        target: { class_id: cid, class_name: hwStr_(cls.class_name), date: date },
        before: '',
        after: checks.length + '건',
        text: cls.class_name + ' ' + date + ' 숙제 체크 ' + checks.length + '건: ' +
          (lines.length > 10 ? lines.slice(0, 10).join(', ') + ' 외 ' + (lines.length - 10) + '건' : lines.join(', ')) +
          ' · 확인한 수업일 학생 기록의 과제 등급도 다시 계산'
      };
    },
    run: function (svc, args) {
      return svc.api.saveHomeworkChecks(args);
    },
    verify: function (svc, args) {
      var session = svc.api.getSessionHomework(args.lesson_date, args.class_id);
      var bad = args.checks.filter(function (c) {
        var item = hwFindItem_(svc, session.items, args.lesson_date, args.class_id, c.student_id, c.item_id ? { item_id: c.item_id } : { title: c.title });
        if (!item) return true;
        var row = session.checks.filter(function (k) {
          return hwStr_(k.item_id) === hwStr_(item.item_id) && hwStr_(k.student_id) === hwStr_(c.student_id);
        })[0];
        return (row ? hwStr_(row.status) : '') !== c.status;
      });
      return { ok: !bad.length, after: (args.checks.length - bad.length) + '건 반영' };
    }
  },

  save_student_homework_items: {
    label: '개인 숙제',
    progress: '개인 숙제 준비 중',
    description: '한 학생의 그날 개인 숙제 목록을 통째로 바꿉니다. replace_class가 true면 반 숙제 대신 개인 숙제만 냅니다(그날 수업 기록이 있어야 함). 학생은 search_students, 반은 get_student_profile의 classes로 찾습니다.',
    parameters: {
      type: 'object',
      properties: {
        class_id: CLASS_ID,
        student_id: STUDENT_ID,
        lesson_date: DATE('숙제를 낸 수업일'),
        items: ITEMS,
        titles: Object.assign({}, TITLES, { description: '개인 숙제 제목 목록 (빈 목록이면 개인 숙제 삭제). 교재를 정하려면 items를 씁니다.' }),
        replace_class: { type: 'boolean', description: '반 숙제 대신 개인 숙제만 낼지' }
      },
      required: ['class_id', 'student_id', 'lesson_date']
    },
    limits: { items: '개', titles: '개' },
    preview: function (svc, args) {
      args = args || {};
      var cls = hwClass_(svc, args.class_id);
      var cid = hwStr_(cls.class_id);
      var student = hwStudent_(svc, args.student_id);
      var sid = hwStr_(student.student_id);
      var date = hwDate_(args.lesson_date);
      var lines = hwLines_(svc, cls, date, args);
      var hasReplace = args.replace_class !== undefined && args.replace_class !== null;
      if (!lines && !hasReplace) throw new Error('items나 titles(개인 숙제 목록) 또는 replace_class를 넣어 주세요.');
      var rows = hwOwned_(svc, date, cid, sid);
      var before = hwList_(rows.map(hwTitleOf_));
      var after = lines ? hwList_(lines.map(hwTitleOf_)) : '';
      var lesson = hwLessonRow_(svc, date, cid, sid);
      var prevReplace = LMS.isHomeworkReplaceClass(lesson && lesson.homework_replace_class);
      var replace = hasReplace ? (args.replace_class === true || hwStr_(args.replace_class) === 'Y' || hwStr_(args.replace_class) === 'true') : prevReplace;
      if (hasReplace && replace !== prevReplace && !lesson) throw new Error(student.name + ' 학생의 ' + date + ' ' + cls.class_name + ' 수업 기록이 없어 반 숙제 대체 여부를 저장할 수 없습니다. 먼저 수업 기록을 만들어 주세요.');
      var parts = [];
      var dropped = 0;
      if (lines && !hwSameLines_(rows, lines)) {
        parts.push('개인 숙제 ' + before + ' → ' + after);
        dropped = hwDroppedChecks_(svc, date, cid, sid, lines);
      }
      if (replace !== prevReplace) parts.push(replace ? '반 숙제 대신 개인 숙제만' : '반 숙제도 함께');
      if (!parts.length) throw new Error('바뀌는 내용이 없습니다.');
      var out = { class_id: cid, student_id: sid, lesson_date: date };
      if (lines) out.items = hwItemArgs_(lines);
      if (hasReplace) out.replace_class = replace;
      return {
        args: out,
        target: { student_id: sid, student_name: hwStr_(student.name), class_name: hwStr_(cls.class_name), date: date },
        before: before,
        after: after,
        text: student.name + ' · ' + cls.class_name + ' ' + date + ': ' + parts.join(', ') + (dropped ? ' · 빠지는 항목의 숙제 체크 ' + dropped + '건 삭제' : '')
      };
    },
    run: function (svc, args) {
      var data = { lesson_date: args.lesson_date, class_id: args.class_id, student_id: args.student_id };
      if (args.items) data.items = args.items;
      if (args.replace_class !== undefined) data.replace_class = args.replace_class ? 'Y' : '';
      return svc.api.saveStudentHomeworkItems(data);
    },
    verify: function (svc, args) {
      var stored = hwOwned_(svc, args.lesson_date, args.class_id, args.student_id);
      var ok = !args.items || hwSameLines_(stored, args.items);
      if (ok && args.replace_class !== undefined) {
        var lesson = hwLessonRow_(svc, args.lesson_date, args.class_id, args.student_id);
        ok = !lesson || LMS.isHomeworkReplaceClass(lesson.homework_replace_class) === !!args.replace_class;
      }
      return { ok: ok, after: hwList_(stored.map(hwTitleOf_)) };
    }
  }
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = actions;
}
