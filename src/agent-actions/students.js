/**
 * AI write actions: students and class assignments. Definition shape: src/08_AgentActions.js.
 * Previews ask the assignment module's checks (svc.assignments.check), so a preview refuses with
 * the message the change itself would throw; run re-checks everything.
 */
var LMS = (typeof LMS !== 'undefined') ? LMS : {};
if (typeof module !== 'undefined' && module.exports && typeof require === 'function') {
  LMS = require('../00_Core.js');
  require('../28_StudentTextbooks.js');
}

var STUDENT_ID = LMS.AGENT_PARAM.studentId;
var CLASS_ID = LMS.AGENT_PARAM.classId;
var DATE = LMS.AGENT_PARAM.date;

var REL_ID = { type: 'string', description: '반 배정 ID (예: REL-0003). 모르면 비우고 student_id와 class_id를 함께 넣습니다.' };
var REL_STUDENT = { type: 'string', description: '학생 ID (rel_id 대신 class_id와 함께 사용, search_students로 찾음)' };
var REL_CLASS = { type: 'string', description: '반 ID (rel_id 대신 student_id와 함께 사용, get_student_profile의 classes 또는 list_classes로 찾음)' };

var OWN_BOOKS_PARAM = {
  type: 'array',
  maxItems: 30,
  description: '학생의 개별 교재 전체 목록. 목록에 없는 기존 교재는 지워지므로 get_student_profile의 textbooks를 그대로 가져와 바꿀 곳만 고칩니다.',
  items: {
    type: 'object',
    properties: {
      book_id: { type: 'string', description: '기존 교재면 그 book_id, 새 교재면 비움' },
      name: { type: 'string', description: '교재 이름' },
      class_id: { type: 'string', description: '이 교재를 쓰는 반 (get_student_profile의 classes). 비우면 학생이 다니는 모든 반' },
      from: DATE('시작일 (모르면 비움)'),
      to: DATE('다 쓴 날 (사용 중이면 비움)'),
      units: {
        type: 'array',
        description: '이 교재의 단원 전체 목록 (순서대로). 넣지 않으면 기존 단원을 그대로 둡니다',
        items: {
          type: 'object',
          properties: {
            unit_id: { type: 'string', description: '기존 단원이면 그 unit_id, 새 단원이면 비움' },
            title: { type: 'string', description: '단원 이름' },
            completed: { type: 'boolean', description: '끝낸 단원이면 true' }
          },
          required: ['title']
        }
      }
    },
    required: ['name']
  }
};

/**
 * The full book and unit lists a set_student_textbooks call asks for. A new book gets a key ('new-1')
 * its units point at; a book without units keeps its stored ones.
 */
function stuOwnInput_(row, sent, curriculum) {
  var stored = LMS.studentTextbooks(row);
  var storedUnits = LMS.studentCurriculum(row);
  var books = sent.map(function (b, i) {
    var id = stuStr_(b && b.book_id);
    // A proposal being applied names its new books 'new-N', as its preview did.
    if (id && !/^new-\d+$/.test(id) && !stored.some(function (x) { return x.book_id === id; })) {
      throw new Error('개별 교재(' + id + ')를 찾을 수 없습니다. get_student_profile로 book_id를 확인하고, 새 교재는 book_id를 비워 주세요.');
    }
    return { book_id: id || 'new-' + (i + 1), class_id: stuStr_(b && b.class_id), name: stuStr_(b && b.name), from: stuStr_(b && b.from), to: stuStr_(b && b.to) };
  });
  if (Array.isArray(curriculum)) return { textbooks: books, curriculum: curriculum };
  curriculum = [];
  books.forEach(function (b, i) {
    var units = sent[i] && sent[i].units;
    if (Array.isArray(units)) {
      units.forEach(function (u) {
        curriculum.push({ unit_id: stuStr_(u && u.unit_id), book_id: b.book_id, title: stuStr_(u && u.title), completed: !!(u && u.completed === true) });
      });
    } else {
      storedUnits.filter(function (u) { return u.book_id === b.book_id; }).forEach(function (u) { curriculum.push(u); });
    }
  });
  return { textbooks: books, curriculum: curriculum };
}

/** Books and units without ids, for comparing what was saved with what was asked. */
function stuOwnKey_(books, units) {
  return JSON.stringify(books.map(function (b) {
    return [b.name, b.class_id, b.from, b.to, units.filter(function (u) { return u.book_id === b.book_id; }).map(function (u) { return [u.title, !!u.completed]; })];
  }));
}

var STUDENT_FIELDS = {
  name: { type: 'string', description: '학생 이름' },
  grade: { type: 'string', enum: LMS.GRADE_OPTIONS, description: '학년' },
  school: { type: 'string', description: '학교' },
  student_phone: { type: 'string', description: '학생 전화번호' },
  parent_phone: { type: 'string', description: '학부모 전화번호' },
  enrollment_date: DATE('등록일'),
  status: { type: 'string', enum: LMS.STUDENT_STATUS, description: '재원, 휴원, 퇴원' },
  memo: { type: 'string', description: '메모' }
};
var STU_FIELDS_ = Object.keys(STUDENT_FIELDS);
var STU_FIELD_LABELS_ = {
  name: '이름', grade: '학년', school: '학교', student_phone: '학생 전화', parent_phone: '학부모 전화',
  enrollment_date: '등록일', status: '상태', memo: '메모'
};

function stuStr_(v) {
  return LMS.toStr(v);
}

function stuShort_(v) {
  var s = stuStr_(v).replace(/\s+/g, ' ');
  return s.length > 40 ? s.slice(0, 40) + '…' : s;
}

function stuNames_(names) {
  return names.length > 10 ? names.slice(0, 10).join(', ') + ' 외 ' + (names.length - 10) + '명' : names.join(', ');
}

function stuRow_(svc, id) {
  var s = LMS.findById(svc.table('Students'), 'student_id', stuStr_(id));
  if (!s) throw new Error('학생(' + (stuStr_(id) || '없음') + ')을 찾을 수 없습니다. search_students로 student_id를 확인해 주세요.');
  return s;
}

function stuClass_(svc, id) {
  var c = LMS.findById(svc.table('Classes'), 'class_id', stuStr_(id));
  if (!c) throw new Error('반(' + (stuStr_(id) || '없음') + ')을 찾을 수 없습니다. list_classes로 class_id를 확인해 주세요.');
  return c;
}

function stuDate_(v, label) {
  var d = stuStr_(v);
  if (!LMS.isIsoDate(d)) throw new Error(label + '을(를) YYYY-MM-DD로 입력해 주세요.');
  return d;
}

/** Throws the assignment module's refusal ('' passes). */
function stuRefuse_(problem) {
  if (problem) throw new Error(problem);
}

function stuClassNames_(svc, rels) {
  return rels.map(function (r) { return LMS.agentClassName(svc.table, r.class_id); });
}

function stuRel_(svc, relId) {
  return LMS.findById(svc.table('StudentClasses'), 'id', stuStr_(relId));
}

/**
 * The assignment a tool acts on: rel_id, or the student's row in class_id. prefer: 'open' (현재
 * regular), 'regular' (현재 first, else the latest regular row), 'temp' (임시 placement).
 */
function stuPickRel_(svc, args, prefer) {
  if (stuStr_(args.rel_id)) {
    var byId = stuRel_(svc, args.rel_id);
    if (!byId) throw new Error('반 배정(' + stuStr_(args.rel_id) + ')을 찾을 수 없습니다.');
    return byId;
  }
  var sid = stuStr_(args.student_id);
  var cid = stuStr_(args.class_id);
  if (!sid || !cid) throw new Error('rel_id 또는 student_id와 class_id를 함께 입력해 주세요.');
  stuRow_(svc, sid);
  stuClass_(svc, cid);
  var rows = svc.table('StudentClasses').filter(function (r) {
    return stuStr_(r.student_id) === sid && stuStr_(r.class_id) === cid;
  }).sort(function (a, b) { return stuStr_(b.start_date).localeCompare(stuStr_(a.start_date)); });
  var hit;
  if (prefer === 'temp') {
    hit = rows.filter(function (r) { return stuStr_(r.status) === '임시'; })[0];
  } else {
    var regular = rows.filter(function (r) { return stuStr_(r.status) !== '임시'; });
    hit = regular.filter(function (r) { return stuStr_(r.status) === '현재'; })[0] || (prefer === 'regular' ? regular[0] : null);
  }
  if (!hit) throw new Error(LMS.agentStudentName(svc.table, sid) + ' 학생의 ' + LMS.agentClassName(svc.table, cid) + ' ' + (prefer === 'temp' ? '시험대비 배정' : '현재 반 배정') + '을 찾을 수 없습니다.');
  return hit;
}

function stuRelLabel_(rel) {
  return stuStr_(rel.start_date) + ' ~ ' + (stuStr_(rel.end_date) || '현재');
}

function stuPickFields_(args) {
  var out = {};
  STU_FIELDS_.forEach(function (k) {
    if (args[k] !== undefined && args[k] !== null) out[k] = stuStr_(args[k]);
  });
  return out;
}

function stuWithdrawNote_(svc, studentIds) {
  var rels = [];
  studentIds.forEach(function (sid) { rels = rels.concat(svc.assignments.openRegular(sid)); });
  return rels.length ? ' · 반 배정 ' + rels.length + '건(' + stuNames_(stuClassNames_(svc, rels)) + ') 종료' : '';
}

var actions = {
  create_student: {
    label: '학생 추가',
    progress: '학생 추가 준비 중',
    description: '새 학생을 등록합니다. class_id를 넣으면 등록일부터 그 반에 배정합니다(반은 list_classes로 찾음). 같은 이름 학생이 있는지 search_students로 먼저 확인합니다.',
    destructive: false,
    parameters: {
      type: 'object',
      properties: Object.assign({}, STUDENT_FIELDS, { class_id: Object.assign({}, CLASS_ID, { description: '처음 배정할 반 ID (선택, list_classes로 찾음)' }) }),
      required: ['name']
    },
    preview: function (svc, args) {
      args = args || {};
      var fields = stuPickFields_(args);
      var input = LMS.validateStudentInput(fields, false);
      var classId = stuStr_(args.class_id);
      var classPart = '';
      if (classId) {
        var cls = stuClass_(svc, classId);
        stuRefuse_(svc.assignments.check.assign(
          { class_id: cls.class_id, start_date: input.enrollment_date },
          { student_id: '', status: input.status }
        ));
        classPart = ' · ' + cls.class_name + ' 배정 (' + (input.enrollment_date || '오늘') + '부터)';
      }
      var same = svc.table('Students').filter(function (s) { return stuStr_(s.name) === input.name; });
      var warn = same.length ? ' ※ 같은 이름 학생이 이미 있습니다(' + same.map(function (s) { return s.student_id; }).join(', ') + ')' : '';
      fields.grade = input.grade;
      fields.status = input.status;
      if (classId) fields.class_id = classId;
      return {
        args: fields,
        target: { student_id: '', student_name: input.name },
        before: '',
        after: input.name,
        text: '학생 추가: ' + input.name + ' (' + [input.grade, input.school, input.status].filter(Boolean).join(', ') + ')' + classPart + warn
      };
    },
    run: function (svc, args) {
      return svc.api.createStudent(args);
    },
    verify: function (svc, args, ran) {
      var row = ran && ran.student_id ? LMS.findById(svc.table('Students'), 'student_id', ran.student_id) : null;
      var ok = !!row && stuStr_(row.name) === stuStr_(args.name);
      if (ok && args.class_id) ok = svc.assignments.openRegular(row.student_id).some(function (r) { return stuStr_(r.class_id) === stuStr_(args.class_id); });
      return { ok: ok, after: row ? row.student_id : '' };
    }
  },

  update_student: {
    label: '학생 정보 수정',
    progress: '학생 정보 수정 준비 중',
    description: '학생 정보(이름·학년·학교·연락처·등록일·상태·메모)를 고칩니다. 바꿀 항목만 넣습니다. 상태를 퇴원으로 바꾸면 다니는 반 배정이 모두 끝납니다. student_id는 search_students로 찾습니다.',
    parameters: {
      type: 'object',
      properties: Object.assign({ student_id: STUDENT_ID }, STUDENT_FIELDS, {
        sync_class_start: { type: 'boolean', description: '등록일을 바꿀 때 첫 반 시작일도 함께 옮김' }
      }),
      required: ['student_id']
    },
    preview: function (svc, args) {
      args = args || {};
      var row = stuRow_(svc, args.student_id);
      var changes = stuPickFields_(args);
      var input = LMS.validateStudentInput(Object.assign({}, row, changes), true);
      var diff = [];
      var aiDiff = [];
      var details = [];
      var out = { student_id: row.student_id };
      Object.keys(changes).forEach(function (k) {
        var next = k === 'enrollment_date' ? (input.enrollment_date || stuStr_(row.enrollment_date)) : input[k];
        if (stuStr_(row[k]) === next) return;
        out[k] = next;
        details.push({ label: STU_FIELD_LABELS_[k], before: stuStr_(row[k]), after: next });
        var line = STU_FIELD_LABELS_[k] + ' ' + (stuShort_(row[k]) || '없음') + ' → ' + (stuShort_(next) || '없음');
        diff.push(line);
        // The AI is told that a phone number changes, not the stored number or the new one.
        aiDiff.push(k === 'student_phone' || k === 'parent_phone' ? STU_FIELD_LABELS_[k] + ' 변경 ' + LMS.PHONE_OMITTED : line);
      });
      if (!diff.length) throw new Error('바뀌는 내용이 없습니다. 바꿀 항목과 새 값을 입력해 주세요.');
      if (args.sync_class_start && out.enrollment_date) out.sync_class_start = true;
      var note = out.status === '퇴원' ? stuWithdrawNote_(svc, [row.student_id]) : '';
      if (out.sync_class_start) note += ' · 첫 반 시작일도 등록일에 맞춤';
      return {
        args: out,
        target: { student_id: row.student_id, student_name: stuStr_(row.name) },
        before: diff.join(', '),
        after: '',
        text: stuStr_(row.name) + ' 정보 수정: ' + diff.join(', ') + note,
        details: details,
        ai_text: stuStr_(row.name) + ' 정보 수정: ' + aiDiff.join(', ') + note
      };
    },
    run: function (svc, args) {
      var row = stuRow_(svc, args.student_id);
      return svc.api.updateStudent(Object.assign({}, row, args));
    },
    verify: function (svc, args) {
      var row = LMS.findById(svc.table('Students'), 'student_id', args.student_id);
      var ok = !!row && STU_FIELDS_.every(function (k) { return args[k] === undefined || stuStr_(row[k]) === stuStr_(args[k]); });
      return { ok: ok, after: row ? stuStr_(row.name) : '' };
    }
  },

  set_student_textbooks: {
    label: '개별 교재 설정',
    progress: '개별 교재 준비 중',
    description: '개별 진도를 나가는 학생의 개별 교재(이름·쓰는 반·기간·단원)를 정합니다. textbooks에 전체 목록을 넣습니다. ' +
      'class_books_too가 true면 반 교재 진도와 함께 기록하고, false면 개별 교재 진도를 적은 날은 반 진도 대신 그 진도로 기록합니다. ' +
      '그날 개별 교재 진도는 save_own_book_progress로 적습니다. student_id는 search_students로 찾습니다.',
    surfaces: ['assistant', 'mcp'],
    limits: { textbooks: '권' },
    parameters: {
      type: 'object',
      properties: {
        student_id: STUDENT_ID,
        textbooks: OWN_BOOKS_PARAM,
        class_books_too: { type: 'boolean', description: '반 교재 진도도 함께 기록할지 (넣지 않으면 그대로)' }
      },
      required: ['student_id', 'textbooks']
    },
    preview: function (svc, args) {
      args = args || {};
      var row = stuRow_(svc, args.student_id);
      if (!Array.isArray(args.textbooks)) throw new Error('textbooks에 개별 교재 전체 목록을 넣어 주세요.');
      var input = stuOwnInput_(row, args.textbooks, args.curriculum);
      var n = 0;
      var make = function () { n += 1; return 'new-check-' + n; };
      var classIds = svc.table('Classes').map(function (c) { return stuStr_(c.class_id); });
      var next = LMS.normalizeStudentTextbooks(input, row, make, make, classIds);
      var before = LMS.studentTextbooks(row);
      var beforeUnits = LMS.studentCurriculum(row);
      var className = function (id) { return id ? LMS.agentClassName(svc.table, id) : '모든 반'; };
      var diff = LMS.textbookChanges(before, next.textbooks);
      // The line counts the units of a book; which they are, and which are done, goes in the details.
      var details = [];
      var unitLines = function (list) { return list.map(function (u) { return (u.completed ? '✓ ' : '· ') + stuStr_(u.title); }).join('\n'); };
      before.forEach(function (b) {
        if (next.textbooks.some(function (x) { return x.book_id === b.book_id; })) return;
        var gone = beforeUnits.filter(function (u) { return u.book_id === b.book_id; });
        if (gone.length) details.push({ label: '「' + stuStr_(b.name) + '」 지워지는 단원', before: unitLines(gone), after: '', hidden: true });
      });
      next.textbooks.forEach(function (b) {
        var prev = before.filter(function (x) { return x.book_id === b.book_id; })[0];
        if (prev && prev.class_id !== b.class_id) diff.push('교재 「' + b.name + '」 반 ' + className(prev.class_id) + ' → ' + className(b.class_id));
        if (!prev && b.class_id) diff.push('교재 「' + b.name + '」 반 ' + className(b.class_id));
        var was = beforeUnits.filter(function (u) { return u.book_id === b.book_id; });
        var now = next.curriculum.filter(function (u) { return u.book_id === b.book_id; });
        var key = function (list) { return JSON.stringify(list.map(function (u) { return [u.title, u.completed]; })); };
        if (key(was) !== key(now)) {
          diff.push('「' + b.name + '」 단원 ' + now.length + '개(끝냄 ' + now.filter(function (u) { return u.completed; }).length + '개)');
          details.push({ label: '「' + stuStr_(b.name) + '」 단원', before: unitLines(was), after: unitLines(now), hidden: true });
        }
      });
      var out = { student_id: row.student_id, textbooks: input.textbooks, curriculum: input.curriculum };
      if (args.class_books_too !== undefined && args.class_books_too !== null) {
        var withClass = args.class_books_too === true || stuStr_(args.class_books_too) === 'true' || stuStr_(args.class_books_too) === 'Y';
        out.class_books_too = withClass ? 'Y' : '';
        if (withClass !== LMS.studentBooksWithClass(row)) diff.push(withClass ? '반 교재 진도와 함께 기록' : '개별 교재 진도를 적은 날은 반 진도 대신 기록');
      }
      if (!diff.length) throw new Error('바뀌는 내용이 없습니다. 바꿀 항목과 새 값을 입력해 주세요.');
      return {
        args: out,
        target: { student_id: row.student_id, student_name: stuStr_(row.name) },
        before: diff.join(', '),
        after: '',
        text: stuStr_(row.name) + ' 개별 교재: ' + diff.join(', '),
        details: details
      };
    },
    run: function (svc, args) {
      return svc.api.saveStudentTextbooks(args);
    },
    verify: function (svc, args) {
      var row = LMS.findById(svc.table('Students'), 'student_id', args.student_id);
      var units = (args.curriculum || []).filter(function (u) { return stuStr_(u.title); });
      var ok = !!row && stuOwnKey_(LMS.studentTextbooks(row), LMS.studentCurriculum(row)) === stuOwnKey_(args.textbooks, units) &&
        (args.class_books_too === undefined || (LMS.studentBooksWithClass(row) ? 'Y' : '') === args.class_books_too);
      return { ok: ok, after: row ? LMS.studentTextbooks(row).map(function (b) { return b.name; }).join(', ') : '' };
    }
  },

  archive_student: {
    label: '학생 퇴원',
    progress: '퇴원 처리 준비 중',
    description: '학생을 퇴원 처리합니다. 다니는 반 배정과 시험대비 배정이 끝나고, 기록은 남습니다. student_id는 search_students로 찾습니다.',
    parameters: { type: 'object', properties: { student_id: STUDENT_ID }, required: ['student_id'] },
    preview: function (svc, args) {
      var row = stuRow_(svc, args && args.student_id);
      if (stuStr_(row.status) === '퇴원') throw new Error(row.name + ' 학생은 이미 퇴원 상태입니다.');
      return {
        args: { student_id: row.student_id },
        target: { student_id: row.student_id, student_name: stuStr_(row.name) },
        before: stuStr_(row.status),
        after: '퇴원',
        text: stuStr_(row.name) + ' 퇴원 처리 (' + stuStr_(row.status) + ' → 퇴원)' + stuWithdrawNote_(svc, [row.student_id])
      };
    },
    run: function (svc, args) {
      return svc.api.archiveStudent(args.student_id);
    },
    verify: function (svc, args) {
      var row = LMS.findById(svc.table('Students'), 'student_id', args.student_id);
      var ok = !!row && stuStr_(row.status) === '퇴원' && !svc.assignments.openRegular(args.student_id).length;
      return { ok: ok, after: row ? stuStr_(row.status) : '' };
    }
  },

  set_students_status: {
    label: '학생 상태 일괄 변경',
    progress: '학생 상태 변경 준비 중',
    description: '여러 학생의 상태(재원·휴원·퇴원)를 한꺼번에 바꿉니다. 퇴원이면 각 학생의 반 배정이 끝납니다. student_id는 search_students(include_inactive) 또는 get_class_members로 찾습니다.',
    parameters: {
      type: 'object',
      properties: {
        student_ids: { type: 'array', maxItems: LMS.AGENT_BATCH_MAX, items: { type: 'string' }, description: '학생 ID 목록 (최대 ' + LMS.AGENT_BATCH_MAX + '명)' },
        status: { type: 'string', enum: LMS.STUDENT_STATUS, description: '바꿀 상태' }
      },
      required: ['student_ids', 'status']
    },
    limits: { student_ids: '명' },
    preview: function (svc, args) {
      args = args || {};
      var status = LMS.assertEnum(stuStr_(args.status), LMS.STUDENT_STATUS, '학생 상태');
      var ids = LMS.uniqueIds(args.student_ids);
      if (!ids.length) throw new Error('상태를 바꿀 학생을 골라 주세요.');
      var rows = ids.map(function (id) { return stuRow_(svc, id); });
      var changing = rows.filter(function (r) { return stuStr_(r.status) !== status; });
      if (!changing.length) throw new Error('고른 학생이 모두 이미 ' + status + ' 상태입니다.');
      var names = changing.map(function (r) { return r.name + '(' + stuStr_(r.status) + ')'; });
      var same = rows.length - changing.length;
      var note = status === '퇴원' ? stuWithdrawNote_(svc, changing.map(function (r) { return r.student_id; })) : '';
      return {
        args: { student_ids: changing.map(function (r) { return r.student_id; }), status: status },
        target: { student_id: '', student_name: changing.map(function (r) { return r.name; }).join(', ') },
        before: names.join(', '),
        after: status,
        text: '학생 ' + changing.length + '명 상태 → ' + status + ': ' + stuNames_(names) + (same ? ' (이미 ' + status + '인 ' + same + '명 제외)' : '') + note
      };
    },
    run: function (svc, args) {
      return svc.api.setStudentsStatus({ student_ids: args.student_ids, status: args.status });
    },
    verify: function (svc, args) {
      var bad = args.student_ids.filter(function (id) {
        var row = LMS.findById(svc.table('Students'), 'student_id', id);
        return !row || stuStr_(row.status) !== args.status;
      });
      return { ok: !bad.length, after: (args.student_ids.length - bad.length) + '명 ' + args.status };
    }
  },

  promote_grades: {
    label: '학년 일괄 올림',
    progress: '학년 올림 준비 중',
    description: '새 학년도에 재원생 전체의 학년을 한 단계씩 올립니다(초6→중1, 중3→고1 등, 고3·기타는 그대로). 실행할 때마다 다시 올라가므로 한 해에 한 번만, 강사가 분명히 요청했을 때만 씁니다.',
    parameters: { type: 'object', properties: {} },
    preview: function (svc, args) {
      args = args || {};
      var p = svc.api.previewGradePromotion();
      if (!p.total) throw new Error('학년을 올릴 재원생이 없습니다.');
      if (args.expected_total !== undefined && args.expected_total !== null && args.expected_total !== '' && Number(args.expected_total) !== p.total) {
        throw new Error('학년 올림 대상이 ' + args.expected_total + '명에서 ' + p.total + '명으로 바뀌었습니다. 다시 확인해 주세요.');
      }
      var parts = p.items.filter(function (it) { return it.count; }).map(function (it) {
        return it.from_grade + '→' + it.to_grade + ' ' + it.count + '명';
      });
      return {
        args: { expected_total: p.total },
        target: { student_id: '', student_name: '재원생 ' + p.total + '명' },
        before: '',
        after: p.total + '명',
        text: '재원생 학년 일괄 올림 ' + p.total + '명: ' + parts.join(', ') +
          (p.skipped.length ? ' · 고3·기타 ' + p.skipped.length + '명은 그대로' : '') + ' (실행할 때마다 한 학년씩 올라갑니다)'
      };
    },
    run: function (svc) {
      return svc.api.promoteGrades();
    },
    verify: function (svc, args, ran) {
      var updated = (ran && ran.updated) || [];
      var ok = updated.length === Number(args.expected_total) && updated.every(function (u) {
        var row = LMS.findById(svc.table('Students'), 'student_id', u.student_id);
        return !!row && stuStr_(row.grade) === u.to_grade;
      });
      return { ok: ok, after: updated.length + '명' };
    }
  },

  assign_student_to_class: {
    label: '반 배정',
    progress: '반 배정 준비 중',
    description: '학생을 반에 추가로 배정합니다(기존 반은 그대로). 반을 옮기려면 move_student를 씁니다. 학생은 search_students, 반은 list_classes로 찾습니다. 시험대비 반은 add_temp_assignment를 씁니다.',
    destructive: false,
    parameters: {
      type: 'object',
      properties: { student_id: STUDENT_ID, class_id: CLASS_ID, start_date: DATE('반 시작일') },
      required: ['student_id', 'class_id', 'start_date']
    },
    preview: function (svc, args) {
      args = args || {};
      var student = stuRow_(svc, args.student_id);
      var cls = stuClass_(svc, args.class_id);
      var start = stuDate_(args.start_date, '반 시작일');
      stuRefuse_(svc.assignments.check.assign({ student_id: student.student_id, class_id: cls.class_id, start_date: start }));
      var others = stuClassNames_(svc, svc.assignments.openRegular(student.student_id));
      return {
        args: { student_id: student.student_id, class_id: cls.class_id, start_date: start },
        target: { student_id: student.student_id, student_name: stuStr_(student.name), class_name: stuStr_(cls.class_name), date: start },
        before: others.join(', '),
        after: stuStr_(cls.class_name),
        text: stuStr_(student.name) + ' → ' + cls.class_name + ' 배정 (' + start + '부터)' +
          (others.length ? ' · 기존 반 ' + others.join(', ') + '은 그대로 (옮기려면 move_student)' : '')
      };
    },
    run: function (svc, args) {
      return svc.api.assignStudentToClass(args);
    },
    verify: function (svc, args, ran) {
      var rel = ran && ran.id ? stuRel_(svc, ran.id) : null;
      var ok = !!rel && stuStr_(rel.status) === '현재' && stuStr_(rel.class_id) === args.class_id && stuStr_(rel.start_date) === args.start_date;
      return { ok: ok, after: rel ? rel.id : '' };
    }
  },

  move_student: {
    label: '반 이동',
    progress: '반 이동 준비 중',
    description: '학생을 다른 반으로 옮깁니다. 지금 반은 이동일 전날로 끝나고, 새 반 배정이 이동일부터 시작됩니다. 두 반 이상 다니면 from_class_id로 떠날 반을 정합니다(get_student_profile의 classes).',
    parameters: {
      type: 'object',
      properties: {
        student_id: STUDENT_ID,
        class_id: Object.assign({}, CLASS_ID, { description: '옮겨 갈 반 ID (list_classes로 찾음)' }),
        start_date: DATE('이동일 (새 반 첫날)'),
        from_class_id: { type: 'string', description: '떠날 반 ID (두 반 이상 다닐 때 필수)' }
      },
      required: ['student_id', 'class_id', 'start_date']
    },
    preview: function (svc, args) {
      args = args || {};
      var student = stuRow_(svc, args.student_id);
      var to = stuClass_(svc, args.class_id);
      var start = stuDate_(args.start_date, '이동일');
      var open = svc.assignments.openRegular(student.student_id);
      var rel;
      if (stuStr_(args.from_class_id)) {
        rel = open.filter(function (r) { return stuStr_(r.class_id) === stuStr_(args.from_class_id); })[0];
        if (!rel) throw new Error(student.name + ' 학생은 ' + LMS.agentClassName(svc.table, args.from_class_id) + '에 다니고 있지 않습니다.');
      } else {
        if (!open.length) throw new Error(student.name + ' 학생은 지금 다니는 반이 없습니다. assign_student_to_class를 써 주세요.');
        if (open.length > 1) throw new Error(student.name + ' 학생은 두 반 이상(' + stuClassNames_(svc, open).join(', ') + ') 다닙니다. from_class_id로 어느 반에서 옮길지 정해 주세요.');
        rel = open[0];
      }
      var out = { student_id: student.student_id, class_id: to.class_id, from_class_id: stuStr_(rel.class_id), start_date: start };
      stuRefuse_(svc.assignments.check.move(out));
      var fromName = LMS.agentClassName(svc.table, rel.class_id);
      return {
        args: out,
        target: { student_id: student.student_id, student_name: stuStr_(student.name), class_name: stuStr_(to.class_name), date: start },
        before: fromName,
        after: stuStr_(to.class_name),
        text: stuStr_(student.name) + ' 반 이동: ' + fromName + ' → ' + to.class_name + ' · ' + start + '부터 (' + fromName + ' 마지막 날 ' + LMS.addDays(start, -1) + ')'
      };
    },
    run: function (svc, args) {
      return svc.api.moveStudent(args);
    },
    verify: function (svc, args, ran) {
      var rel = ran && ran.id ? stuRel_(svc, ran.id) : null;
      var open = svc.assignments.openRegular(args.student_id);
      var ok = !!rel && stuStr_(rel.status) === '현재' && stuStr_(rel.class_id) === args.class_id &&
        !open.some(function (r) { return stuStr_(r.class_id) === args.from_class_id; });
      return { ok: ok, after: rel ? LMS.agentClassName(svc.table, rel.class_id) : '' };
    }
  },

  move_students: {
    label: '반 일괄 이동',
    progress: '반 일괄 이동 준비 중',
    description: '한 반의 여러 학생을 다른 반으로 함께 옮깁니다. 한 명이라도 옮길 수 없으면 아무도 옮기지 않습니다. 학생 ID는 get_class_members로 찾습니다.',
    parameters: {
      type: 'object',
      properties: {
        from_class_id: Object.assign({}, CLASS_ID, { description: '지금 반 ID' }),
        to_class_id: Object.assign({}, CLASS_ID, { description: '옮겨 갈 반 ID' }),
        student_ids: { type: 'array', maxItems: LMS.AGENT_BATCH_MAX, items: { type: 'string' }, description: '옮길 학생 ID 목록 (최대 ' + LMS.AGENT_BATCH_MAX + '명)' },
        date: DATE('이동일 (새 반 첫날)')
      },
      required: ['from_class_id', 'to_class_id', 'student_ids', 'date']
    },
    limits: { student_ids: '명' },
    preview: function (svc, args) {
      args = args || {};
      var from = stuClass_(svc, args.from_class_id);
      var to = stuClass_(svc, args.to_class_id);
      var start = stuDate_(args.date, '이동일');
      var ids = LMS.uniqueIds(args.student_ids);
      if (!ids.length) throw new Error('옮길 학생을 골라 주세요.');
      var names = ids.map(function (sid) { return stuRow_(svc, sid).name; });
      var out = { from_class_id: from.class_id, to_class_id: to.class_id, student_ids: ids, date: start };
      stuRefuse_(svc.assignments.check.moveMany(out));
      return {
        args: out,
        target: { student_id: '', student_name: names.join(', '), class_name: stuStr_(to.class_name), date: start },
        before: stuStr_(from.class_name),
        after: stuStr_(to.class_name),
        text: from.class_name + ' → ' + to.class_name + ' ' + ids.length + '명 이동 (' + start + '부터): ' + stuNames_(names)
      };
    },
    run: function (svc, args) {
      return svc.api.moveStudents(args);
    },
    verify: function (svc, args) {
      var bad = args.student_ids.filter(function (sid) {
        var open = svc.assignments.openRegular(sid);
        return !open.some(function (r) { return stuStr_(r.class_id) === args.to_class_id; }) ||
          open.some(function (r) { return stuStr_(r.class_id) === args.from_class_id; });
      });
      return { ok: !bad.length, after: (args.student_ids.length - bad.length) + '명 이동' };
    }
  },

  close_student_class: {
    label: '반에서 빼기',
    progress: '반에서 빼기 준비 중',
    description: '학생을 반에서 뺍니다. 배정은 마지막 수업일까지로 끝나고 기록은 남습니다. rel_id 또는 student_id+class_id로 배정을 고릅니다.',
    parameters: {
      type: 'object',
      properties: { rel_id: REL_ID, student_id: REL_STUDENT, class_id: REL_CLASS, end_date: DATE('마지막 수업일') },
      required: ['end_date']
    },
    preview: function (svc, args) {
      args = args || {};
      var rel = stuPickRel_(svc, args, 'open');
      var end = stuDate_(args.end_date, '마지막 수업일');
      stuRefuse_(svc.assignments.check.close({ id: rel.id, end_date: end }));
      var name = LMS.agentStudentName(svc.table, rel.student_id);
      var cname = LMS.agentClassName(svc.table, rel.class_id);
      return {
        args: { rel_id: rel.id, end_date: end },
        target: { student_id: stuStr_(rel.student_id), student_name: name, class_name: cname, date: end },
        before: stuRelLabel_(rel),
        after: stuStr_(rel.start_date) + ' ~ ' + end,
        text: name + ' ' + cname + '에서 빼기: 마지막 수업일 ' + end + ' (배정 ' + stuRelLabel_(rel) + ')'
      };
    },
    run: function (svc, args) {
      return svc.api.closeStudentClass({ id: args.rel_id, end_date: args.end_date });
    },
    verify: function (svc, args) {
      var rel = stuRel_(svc, args.rel_id);
      var ok = !!rel && stuStr_(rel.status) === '종료' && stuStr_(rel.end_date) === args.end_date;
      return { ok: ok, after: rel ? stuRelLabel_(rel) : '' };
    }
  },

  remove_student_class: {
    label: '반 배정 삭제',
    progress: '반 배정 삭제 준비 중',
    description: '잘못 넣은 반 배정을 지웁니다. 그 반에 이 학생의 수업 기록이나 숙제 체크가 있으면 지울 수 없으니 close_student_class를 씁니다. rel_id 또는 student_id+class_id로 배정을 고릅니다.',
    parameters: {
      type: 'object',
      properties: { rel_id: REL_ID, student_id: REL_STUDENT, class_id: REL_CLASS }
    },
    preview: function (svc, args) {
      args = args || {};
      var rel = stuPickRel_(svc, args, 'regular');
      stuRefuse_(svc.assignments.check.remove({ id: rel.id }));
      var sid = stuStr_(rel.student_id);
      var cid = stuStr_(rel.class_id);
      var name = LMS.agentStudentName(svc.table, sid);
      var cname = LMS.agentClassName(svc.table, cid);
      return {
        args: { rel_id: rel.id },
        target: { student_id: sid, student_name: name, class_name: cname },
        before: stuRelLabel_(rel),
        after: '',
        text: name + '의 ' + cname + ' 배정(' + stuRelLabel_(rel) + ') 삭제: 이 반 수업 기록·숙제 체크 없음, 배정 이력에서도 사라집니다'
      };
    },
    run: function (svc, args) {
      return svc.api.removeStudentClass({ id: args.rel_id });
    },
    verify: function (svc, args) {
      return { ok: !stuRel_(svc, args.rel_id), after: '' };
    }
  },

  update_student_class_start: {
    label: '반 시작일 변경',
    progress: '반 시작일 변경 준비 중',
    description: '반 배정의 시작일을 고칩니다(예: 실제로는 더 일찍 들어온 학생). 이 반 첫 수업 기록보다 늦출 수는 없습니다. rel_id 또는 student_id+class_id로 배정을 고릅니다.',
    parameters: {
      type: 'object',
      properties: { rel_id: REL_ID, student_id: REL_STUDENT, class_id: REL_CLASS, start_date: DATE('새 시작일') },
      required: ['start_date']
    },
    preview: function (svc, args) {
      args = args || {};
      var rel = stuPickRel_(svc, args, 'regular');
      var start = stuDate_(args.start_date, '새 시작일');
      if (start === stuStr_(rel.start_date)) throw new Error('지금 시작일과 같습니다.');
      var p = svc.api.previewClassStartChange({ id: rel.id, start_date: start });
      if (p.problem) throw new Error(p.problem);
      var name = LMS.agentStudentName(svc.table, rel.student_id);
      var cname = LMS.agentClassName(svc.table, rel.class_id);
      var missing = p.missing_count ? ' · 이 학생 기록이 없는 수업일 ' + p.missing_count + '일이 생깁니다(' + p.missing_dates.slice(0, 5).join(', ') + (p.missing_count > 5 ? ' …' : '') + ')' : '';
      return {
        args: { rel_id: rel.id, start_date: start },
        target: { student_id: stuStr_(rel.student_id), student_name: name, class_name: cname, date: start },
        before: stuStr_(rel.start_date),
        after: start,
        text: name + ' ' + cname + ' 시작일: ' + rel.start_date + ' → ' + start + missing
      };
    },
    run: function (svc, args) {
      return svc.api.updateStudentClassStart({ id: args.rel_id, start_date: args.start_date });
    },
    verify: function (svc, args) {
      var rel = stuRel_(svc, args.rel_id);
      var after = rel ? stuStr_(rel.start_date) : '';
      return { ok: after === args.start_date, after: after };
    }
  },

  add_temp_assignment: {
    label: '시험대비 임시 배정',
    progress: '시험대비 배정 준비 중',
    description: '재원생을 시험대비 반에 임시 배정합니다. 그 기간에는 원래 반 수업에서 빠집니다. 시험대비 반은 list_classes(class_type 시험대비)로 찾습니다. 종료일을 비우면 서버가 학교 시험 마지막 날(없으면 반 종료일)로 잡습니다.',
    destructive: false,
    parameters: {
      type: 'object',
      properties: {
        class_id: Object.assign({}, CLASS_ID, { description: '시험대비 반 ID' }),
        student_id: STUDENT_ID,
        start_date: DATE('시작일 (선택)'),
        end_date: DATE('종료일 (선택, 비우면 학교 시험 마지막 날)'),
        source_class_id: { type: 'string', description: '빠지는 원래 반 ID (선택, 비우면 다니는 정규 반)' }
      },
      required: ['class_id', 'student_id']
    },
    preview: function (svc, args) {
      args = args || {};
      var cls = stuClass_(svc, args.class_id);
      var student = stuRow_(svc, args.student_id);
      var given = [stuStr_(args.start_date), stuStr_(args.end_date)].filter(Boolean);
      if (!given.every(LMS.isIsoDate)) throw new Error('날짜를 YYYY-MM-DD로 입력해 주세요.');
      var planArgs = { class_id: cls.class_id, student_id: student.student_id };
      if (stuStr_(args.start_date)) planArgs.start_date = args.start_date;
      if (stuStr_(args.end_date)) planArgs.end_date = args.end_date;
      if (stuStr_(args.source_class_id)) planArgs.source_class_id = stuClass_(svc, args.source_class_id).class_id;
      stuRefuse_(svc.assignments.check.addTemp(planArgs));
      var period = LMS.findById(svc.table('ExamPeriods'), 'exam_period_id', cls.exam_period_id);
      var start = stuStr_(args.start_date) || stuStr_(cls.start_date) || stuStr_(period && period.start_date);
      var endGiven = stuStr_(args.end_date);
      var out = { class_id: cls.class_id, student_id: student.student_id, start_date: start };
      if (endGiven) out.end_date = endGiven;
      if (planArgs.source_class_id) out.source_class_id = planArgs.source_class_id;
      var source = planArgs.source_class_id
        ? LMS.agentClassName(svc.table, planArgs.source_class_id)
        : stuClassNames_(svc, svc.assignments.openRegular(student.student_id)).join(', ');
      var endLabel = endGiven || '학교 시험 마지막 날(또는 반 종료일)';
      return {
        args: out,
        target: { student_id: student.student_id, student_name: stuStr_(student.name), class_name: stuStr_(cls.class_name), date: start },
        before: '',
        after: start + ' ~ ' + endLabel,
        text: student.name + ' → 시험대비 「' + cls.class_name + '」 임시 배정 ' + start + ' ~ ' + endLabel + (source ? ' (그동안 ' + source + ' 수업에서 빠짐)' : '')
      };
    },
    run: function (svc, args) {
      args = args || {};
      var out = { class_id: args.class_id, student_id: args.student_id };
      if (stuStr_(args.start_date)) out.start_date = args.start_date;
      if (stuStr_(args.end_date)) out.end_date = args.end_date;
      if (stuStr_(args.source_class_id)) out.source_class_id = args.source_class_id;
      return svc.api.addTempAssignment(out);
    },
    verify: function (svc, args, ran) {
      var rel = ran && ran.id ? stuRel_(svc, ran.id) : null;
      var ok = !!rel && stuStr_(rel.status) === '임시' && stuStr_(rel.class_id) === args.class_id;
      return { ok: ok, after: rel ? stuRelLabel_(rel) : '' };
    }
  },

  end_temp_assignment: {
    label: '시험대비 조기 복귀',
    progress: '조기 복귀 준비 중',
    description: '시험대비 임시 배정을 일찍 끝냅니다(조기 복귀). date가 시험대비 반의 마지막 수업일이 됩니다. rel_id 또는 student_id+class_id(시험대비 반)로 배정을 고릅니다.',
    parameters: {
      type: 'object',
      properties: { rel_id: REL_ID, student_id: REL_STUDENT, class_id: Object.assign({}, REL_CLASS, { description: '시험대비 반 ID (rel_id 대신 student_id와 함께 사용)' }), date: DATE('시험대비 반 마지막 수업일') },
      required: ['date']
    },
    preview: function (svc, args) {
      args = args || {};
      var rel = stuPickRel_(svc, args, 'temp');
      var d = stuDate_(args.date, '마지막 수업일');
      stuRefuse_(svc.assignments.check.endTemp(rel.id, d));
      var cls = stuClass_(svc, rel.class_id);
      var name = LMS.agentStudentName(svc.table, rel.student_id);
      return {
        args: { rel_id: rel.id, date: d },
        target: { student_id: stuStr_(rel.student_id), student_name: name, class_name: stuStr_(cls.class_name), date: d },
        before: stuStr_(rel.end_date),
        after: d,
        text: name + ' 시험대비 「' + cls.class_name + '」 마지막 수업일: ' + (stuStr_(rel.end_date) || '기간 끝') + ' → ' + d + ' (다음 날부터 원래 반으로 복귀)'
      };
    },
    run: function (svc, args) {
      return svc.api.endTempAssignment(args.rel_id, args.date);
    },
    verify: function (svc, args) {
      var rel = stuRel_(svc, args.rel_id);
      var after = rel ? stuStr_(rel.end_date) : '';
      return { ok: after === args.date, after: after };
    }
  }
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = actions;
}
