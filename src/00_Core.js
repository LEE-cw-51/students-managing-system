/**
 * Shared domain constants and pure functions.
 * Works in the browser (imported by React screens) and Node (module.exports).
 */
var LMS = LMS || {};

LMS.TZ = 'Asia/Seoul';

LMS.PREFIX = {
  student: 'STU',
  class: 'CLS',
  relation: 'REL',
  lesson: 'LES',
  monthly: 'MTH',
  note: 'NTS',
  makeup: 'MKP',
  classSession: 'CSN',
  task: 'TSK',
  plan: 'PLN',
  homeworkItem: 'HWI',
  homeworkCheck: 'HWC',
  session: 'SES',
  examPeriod: 'EXP',
  schoolExam: 'SCX',
  planDraft: 'PDR',
  unit: 'UNT',
  textbook: 'TXB'
};

LMS.TABLES = {
  Students: [
    'student_id', 'name', 'grade', 'school', 'student_phone', 'parent_phone',
    'enrollment_date', 'status', 'memo', 'created_at', 'updated_at',
    'textbooks', 'curriculum', 'class_books_too'
  ],
  Classes: [
    'class_id', 'school_year', 'semester', 'grade', 'class_name', 'teacher',
    'weekday', 'start_time', 'end_time', 'textbooks', 'textbook', 'textbook_history', 'current_progress',
    'class_homework', 'memo', 'status', 'created_at', 'updated_at',
    'schedule', 'class_type', 'exam_period_id', 'target_school', 'target_grade',
    'curriculum', 'cancel_dates', 'start_date', 'end_date'
  ],
  StudentClasses: [
    'id', 'student_id', 'class_id', 'start_date', 'end_date',
    'status', 'created_at', 'updated_at', 'assignment_type', 'source_class_id', 'reopen_end_date'
  ],
  Lessons: [
    'lesson_id', 'lesson_date', 'student_id', 'class_id', 'attendance',
    'test_status', 'test_score', 'test_max_score', 'test_difficulty',
    'assignment_completion', 'concentration', 'progress', 'homework',
    'special_note', 'student_notice', 'homework_replace_class', 'test_scope',
    'created_at', 'updated_at', 'progress_own', 'test_title', 'test_own', 'book_progress',
    'assignment_before_v10', 'own_book_progress', 'assignment_before_absent'
  ],
  ClassSessionNotices: [
    'id', 'lesson_date', 'class_id', 'class_notice', 'created_at', 'updated_at'
  ],
  ClassSessions: [
    'session_id', 'lesson_date', 'class_id', 'progress', 'content',
    'test_title', 'test_max_score', 'test_difficulty', 'test_scope', 'class_notice', 'memo',
    'created_at', 'updated_at', 'book_progress'
  ],
  ExamPeriods: [
    'exam_period_id', 'title', 'start_date', 'end_date', 'suspended_class_ids',
    'memo', 'status', 'created_at', 'updated_at',
    'exam_year', 'exam_semester', 'exam_type', 'class_resume_dates',
    'class_windows', 'closed_on', 'closed_class_ids'
  ],
  SchoolExams: [
    'school_exam_id', 'school_year', 'semester', 'exam_type', 'title', 'school', 'school_key',
    'grade', 'exam_date', 'textbook', 'scope', 'memo', 'created_at', 'updated_at',
    'exam_end_date', 'math_exam_date'
  ],
  MonthlyReports: [
    'monthly_report_id', 'student_id', 'year', 'month', 'report_text',
    'generated_at', 'updated_at', 'status'
  ],
  CounselingNotes: [
    'note_id', 'student_id', 'kind', 'counsel_date', 'title', 'content',
    'created_at', 'updated_at', 'follow_up_date', 'follow_up_title', 'follow_up_task_id'
  ],
  MakeupSessions: [
    'makeup_id', 'makeup_date', 'start_time', 'end_time', 'kind',
    'class_id', 'student_id', 'title', 'memo', 'status', 'created_at', 'updated_at'
  ],
  Tasks: [
    'task_id', 'due_date', 'kind', 'title', 'memo', 'student_id', 'class_id',
    'status', 'source', 'created_at', 'updated_at'
  ],
  ClassPlans: [
    'plan_id', 'class_id', 'period_type', 'period_key', 'title',
    'objectives', 'content', 'materials', 'homework', 'memo',
    'created_at', 'updated_at', 'unit_ids', 'source', 'rationale', 'done_status'
  ],
  PlanDrafts: [
    'draft_id', 'class_id', 'month', 'mode', 'payload', 'warnings', 'base_version',
    'model', 'status', 'created_at', 'updated_at'
  ],
  HomeworkItems: [
    'item_id', 'lesson_date', 'class_id', 'title', 'sort_order',
    'student_id', 'created_at', 'updated_at', 'book_id', 'book_name', 'text'
  ],
  HomeworkChecks: [
    'check_id', 'item_id', 'student_id', 'status',
    'created_at', 'updated_at', 'status_before_v10', 'status_before_absent'
  ],
  AgentConversations: ['conversation_id', 'title', 'created_at', 'updated_at'],
  AgentMessages: ['message_id', 'conversation_id', 'role', 'content', 'proposal_id', 'created_at', 'client_turn_id'],
  AgentProposals: [
    'proposal_id', 'conversation_id', 'summary', 'calls', 'status', 'result',
    'verification_status', 'created_at', 'executed_at', 'source'
  ],
  AgentUsage: ['used_at', 'kind'],
  OAuthJti: ['jti', 'exp_ms'],
  OAuthGrants: ['grant_id', 'client_name', 'ver', 'created_at', 'last_used_at', 'exp_ms'],
  Settings: ['key', 'value'],
  _Meta: ['prefix', 'next_seq']
};

LMS.GRADE_OPTIONS = [
  '초1', '초2', '초3', '초4', '초5', '초6',
  '중1', '중2', '중3',
  '고1', '고2', '고3',
  '기타'
];

LMS.STUDENT_STATUS = ['재원', '휴원', '퇴원'];
LMS.CLASS_STATUS = ['운영', '종료'];
LMS.REL_STATUS = ['현재', '종료', '임시'];
LMS.CLASS_TYPES = ['정규', '시험대비', '특강'];
LMS.ASSIGNMENT_TYPES = ['정규', '임시'];
LMS.EXAM_STATUS = ['준비', '진행', '종료', '취소'];
LMS.SCHOOL_EXAM_TYPES = ['중간', '기말', '기타'];
LMS.SCHEMA_VERSION = 11;
LMS.SCHEMA_META_KEY = 'SCHEMA';
LMS.TEST_STATUS = ['미실시', '실시'];
LMS.DIFFICULTY = ['상', '중', '하'];
/** Homework grades: A 잘함, B 보통, C 미흡(안 한 숙제 포함). Used for one item and for the day (과제 이행률). */
LMS.ASSIGNMENT = ['A', 'B', 'C'];
/** Letters of the A–F scale used before v10. Its C meant "part done", so only the migration may read an old C. */
LMS.OLD_ASSIGNMENT = { D: 'B', E: 'C', F: 'C' };
LMS.CONCENTRATION = ['A', 'B', 'C', 'D', 'ABSENT'];
LMS.ATTENDANCE = ['출석', '결석'];
/**
 * Stored in place of a grade on a 결석 day: the lesson's assignment_completion and the homework checks
 * that lesson would have graded. It is not a grade, so no rate, average or A·B·C count includes it.
 */
LMS.ABSENT_MARK = 'ABSENT';
LMS.ABSENT_LABEL = '결석';
LMS.REPORT_STATUS = ['임시', '확정'];
LMS.COUNSEL_KIND = ['학생', '학부모'];
LMS.MAKEUP_KIND = ['반', '학생'];
LMS.MAKEUP_STATUS = ['예정', '완료', '취소'];
LMS.TASK_KIND = ['counsel_parent', 'counsel_student', 'homework_check', 'admin', 'other'];
LMS.TASK_STATUS = ['예정', '완료', '취소'];
LMS.TASK_SOURCE = ['manual', 'counseling'];
LMS.PLAN_PERIOD = ['일간', '주간', '월간'];
LMS.PLAN_SOURCE = ['manual', 'split', 'ai'];
LMS.PLAN_DONE_STATUS = ['완료', '일부', '못 함'];
LMS.PLAN_DRAFT_STATUS = ['대기', '적용', '폐기'];
LMS.PLAN_DRAFT_MODE = ['split', 'ai'];
LMS.CURRICULUM_MAX_SESSIONS = 20;
LMS.HOMEWORK_CHECK_STATUS = LMS.ASSIGNMENT;
/** Points a teacher-entered item grade contributes. The average maps back through the bands below. */
LMS.ASSIGNMENT_POINTS = { A: 100, B: 75, C: 50 };
/** Lowest average for A and for B; below that is C. */
LMS.ASSIGNMENT_BANDS = { A: 90, B: 60 };
LMS.WEEKDAYS = ['월', '화', '수', '목', '금', '토', '일'];

LMS.DEFAULT_SETTINGS = {
  academy_name: '학생 관리 시스템',
  teacher_name: '이찬우',
  contact: '010-4552-4496',
  report_greeting: '안녕하세요.',
  report_closing: '궁금하신 점이 있으시면 언제든지 문의해주시길 바랍니다.\n항상 최선을 다해 지도하겠습니다. 감사합니다.',
  assignment_A: '잘함',
  assignment_B: '보통',
  assignment_C: '미흡',
  allowed_emails: '',
  mcp_write_mode: 'read_only',
  // 실명 AI 전송: 'off'(기본)면 외부 AI로 가는 내용에서 학생 이름·학교를 별칭(S1…)으로 바꾼다.
  real_name_ai: 'off',
  // 'on'으로 바꾼 때(서버가 기록). 꺼지면 비운다.
  real_name_ai_at: ''
};

/**
 * Settings the settings screen may save (saveSettings). Every other key is written by the server only:
 * real_name_ai_at, mcp_token_version.
 */
LMS.EDITABLE_SETTINGS = [
  'academy_name', 'teacher_name', 'contact',
  'report_greeting', 'report_closing',
  'assignment_A', 'assignment_B', 'assignment_C',
  'mcp_write_mode', 'real_name_ai'
];

/** True only when a Settings value (or the settings map) turns real-name AI sending on. */
LMS.realNameAiOn = function (valueOrSettings) {
  var v = valueOrSettings && typeof valueOrSettings === 'object' ? valueOrSettings.real_name_ai : valueOrSettings;
  return LMS.toStr(v).toLowerCase() === 'on';
};

/** The alias an AI payload uses for the student at index i (0-based): S1, S2… */
LMS.studentAlias = function (i) {
  return 'S' + (i + 1);
};
/**
 * Claude connector write modes; the first is the default. Claude never approves or rejects:
 * that happens only in the app.
 */
LMS.MCP_WRITE_MODES = ['read_only', 'proposal'];
// Values stored by older versions and the mode they mean now.
LMS.MCP_WRITE_MODE_LEGACY = { direct: 'proposal', claude_approve: 'proposal' };

LMS.META_PREFIXES = ['STU', 'CLS', 'REL', 'LES', 'MTH', 'NTS', 'MKP', 'CSN', 'TSK', 'PLN', 'HWI', 'HWC', 'SES', 'EXP', 'SCX', 'PDR', 'UNT', 'TXB', 'AGC', 'AGM', 'AGP'];

LMS.DAY_INDEX = { 0: '일', 1: '월', 2: '화', 3: '수', 4: '목', 5: '금', 6: '토' };

LMS.isBlank = function (v) {
  return v === null || v === undefined || String(v).trim() === '';
};

LMS.toStr = function (v) {
  if (v === null || v === undefined) return '';
  return String(v).trim();
};

/** Stored mcp_write_mode → one of MCP_WRITE_MODES (legacy values mapped, anything else read-only). */
LMS.normalizeMcpWriteMode = function (value) {
  var v = LMS.toStr(value);
  if (Object.prototype.hasOwnProperty.call(LMS.MCP_WRITE_MODE_LEGACY, v)) return LMS.MCP_WRITE_MODE_LEGACY[v];
  return LMS.MCP_WRITE_MODES.indexOf(v) === -1 ? LMS.MCP_WRITE_MODES[0] : v;
};

/**
 * The mcp_write_mode saveSettings stores. submitted: the map passed to saveSettings; stored:
 * the value already in Settings. Without the key a legacy value is rewritten and any other
 * kept. A legacy value maps to its mode; blank, or an unknown value equal to the stored one
 * (the settings page resends it), is read-only; any other unknown value throws.
 */
LMS.mcpWriteModeToStore = function (submitted, stored) {
  var legacy = LMS.MCP_WRITE_MODE_LEGACY;
  var has = function (key) { return Object.prototype.hasOwnProperty.call(legacy, key); };
  if (!submitted || !Object.prototype.hasOwnProperty.call(submitted, 'mcp_write_mode')) {
    return has(LMS.toStr(stored)) ? legacy[LMS.toStr(stored)] : stored;
  }
  var mode = LMS.toStr(submitted.mcp_write_mode);
  if (has(mode)) mode = legacy[mode];
  if (!mode || (LMS.MCP_WRITE_MODES.indexOf(mode) === -1 && mode === LMS.toStr(stored))) mode = LMS.MCP_WRITE_MODES[0];
  if (LMS.MCP_WRITE_MODES.indexOf(mode) === -1) throw new Error('Claude 쓰기 권한은 조회만(read_only), 승인 대기 제안(proposal) 중에서만 고를 수 있습니다.');
  return mode;
};

LMS.toNum = function (v) {
  if (LMS.isBlank(v)) return null;
  var n = Number(v);
  if (!isFinite(n)) return null;
  return n;
};

LMS.padId = function (n) {
  var s = String(Math.floor(Number(n)));
  while (s.length < 6) s = '0' + s;
  return s;
};

LMS.formatId = function (prefix, n) {
  return prefix + '_' + LMS.padId(n);
};

LMS.parseIdSeq = function (id) {
  if (!id) return 0;
  var parts = String(id).split('_');
  var n = parseInt(parts[parts.length - 1], 10);
  return isFinite(n) ? n : 0;
};

LMS.isIsoDate = function (v) {
  return /^\d{4}-\d{2}-\d{2}$/.test(LMS.toStr(v));
};

LMS.weekdayName = function (isoDate) {
  var parts = LMS.toStr(isoDate).split('-');
  if (parts.length !== 3) return '';
  var d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  return LMS.DAY_INDEX[d.getDay()] || '';
};

LMS.formatKoreanDate = function (isoDate) {
  var raw = LMS.toStr(isoDate);
  var parts = raw.split('-');
  if (parts.length !== 3) return raw;
  var y = Number(parts[0]);
  var m = Number(parts[1]);
  var d = Number(parts[2]);
  var week = LMS.weekdayName(raw);
  return y + '년 ' + m + '월 ' + d + '일' + (week ? ' ' + week + '요일' : '');
};

LMS.classMeetsOn = function (weekdayStr, isoDate) {
  var w = LMS.toStr(weekdayStr);
  if (!w) return true;
  var name = LMS.weekdayName(isoDate);
  return w.indexOf(name) !== -1;
};

/** Ordered unique weekday names from a class weekday string like "월/수" or "화목토". */
LMS.parseClassWeekdays = function (weekdayStr) {
  var raw = LMS.toStr(weekdayStr);
  var found = [];
  LMS.WEEKDAYS.forEach(function (day) {
    if (raw.indexOf(day) !== -1) found.push(day);
  });
  return found;
};

/** Previous class meeting date strictly before isoDate for the given weekday pattern. */
LMS.previousClassMeetingDate = function (weekdayStr, isoDate) {
  var raw = LMS.toStr(isoDate);
  if (!LMS.isIsoDate(raw)) return '';
  var days = LMS.parseClassWeekdays(weekdayStr);
  if (!days.length) return '';
  var cur = LMS.addDays(raw, -1);
  for (var i = 0; i < 21; i++) {
    if (LMS.classMeetsOn(weekdayStr, cur)) return cur;
    cur = LMS.addDays(cur, -1);
  }
  return '';
};

/** Class meeting dates within [start, end] inclusive. */
LMS.classMeetingDatesInRange = function (weekdayStr, start, end) {
  return LMS.datesInRange(start, end).filter(function (date) {
    return LMS.classMeetsOn(weekdayStr, date);
  });
};

/**
 * Normalize a typed time to "HH:MM".
 * "1800" → 18:00, "930" → 09:30, "18" → 18:00, "18:3" / "183" → 18:30.
 * Returns '' for blank input and null when the value cannot be a time.
 */
LMS.normalizeTime = function (raw) {
  var text = LMS.toStr(raw).replace(/\s+/g, '');
  if (!text) return '';
  var h;
  var m;
  var parts = text.split(':');
  if (parts.length === 2) {
    if (!/^\d{1,2}$/.test(parts[0]) || !/^\d{0,2}$/.test(parts[1])) return null;
    h = Number(parts[0]);
    m = parts[1].length === 1 ? Number(parts[1]) * 10 : Number(parts[1] || 0);
  } else if (parts.length === 1 && /^\d{1,4}$/.test(text)) {
    if (text.length <= 2) {
      h = Number(text);
      m = 0;
    } else if (text.length === 3) {
      h = Number(text.slice(0, 1));
      m = Number(text.slice(1));
      if (m > 59) {
        h = Number(text.slice(0, 2));
        m = Number(text.slice(2)) * 10;
      }
    } else {
      h = Number(text.slice(0, 2));
      m = Number(text.slice(2));
    }
  } else {
    return null;
  }
  if (!isFinite(h) || !isFinite(m) || h > 23 || m > 59) return null;
  return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
};

/** Validate and sort a per-weekday schedule: [{ day, start, end }]. */
LMS.normalizeSchedule = function (list) {
  if (typeof list === 'string') {
    try {
      list = JSON.parse(list);
    } catch (e) {
      list = [];
    }
  }
  var seen = {};
  var out = [];
  (Array.isArray(list) ? list : []).forEach(function (item) {
    var day = LMS.toStr(item && item.day);
    if (!day) return;
    if (LMS.WEEKDAYS.indexOf(day) === -1) throw new Error('요일이 올바르지 않습니다: ' + day);
    if (seen[day]) throw new Error(day + '요일이 중복되었습니다.');
    seen[day] = true;
    var start = LMS.normalizeTime(item.start);
    var end = LMS.normalizeTime(item.end);
    if (start === null) throw new Error(day + '요일 시작 시간이 올바르지 않습니다.');
    if (end === null) throw new Error(day + '요일 종료 시간이 올바르지 않습니다.');
    if (start && end && end <= start) {
      throw new Error(day + '요일 종료 시간이 시작 시간보다 늦어야 합니다.');
    }
    out.push({ day: day, start: start, end: end });
  });
  return out.sort(function (a, b) {
    return LMS.WEEKDAYS.indexOf(a.day) - LMS.WEEKDAYS.indexOf(b.day);
  });
};

/** Build a schedule from the legacy "월/수" + single start/end fields. */
LMS.scheduleFromLegacy = function (weekdayStr, start, end) {
  var s = LMS.normalizeTime(start);
  var e = LMS.normalizeTime(end);
  return LMS.parseClassWeekdays(weekdayStr).map(function (day) {
    return { day: day, start: s || LMS.toStr(start), end: e || LMS.toStr(end) };
  });
};

/** Legacy summary fields derived from a schedule. */
LMS.scheduleSummary = function (schedule) {
  var list = schedule || [];
  return {
    weekday: list.map(function (s) { return s.day; }).join('/'),
    start_time: list.length ? LMS.toStr(list[0].start) : '',
    end_time: list.length ? LMS.toStr(list[0].end) : ''
  };
};

/** Human label: "월 18:00–20:00 · 수 19:00–21:00" or "월/수 18:00–20:00" when uniform. */
LMS.scheduleLabel = function (schedule) {
  var list = schedule || [];
  if (!list.length) return '';
  var uniform = list.every(function (s) {
    return s.start === list[0].start && s.end === list[0].end;
  });
  var span = function (s) {
    return s.start ? s.start + (s.end ? '–' + s.end : '') : '';
  };
  if (uniform) {
    var t = span(list[0]);
    return list.map(function (s) { return s.day; }).join('/') + (t ? ' ' + t : '');
  }
  return list.map(function (s) {
    var t2 = span(s);
    return s.day + (t2 ? ' ' + t2 : '');
  }).join(' · ');
};

/** Schedule of a class row, falling back to legacy fields for unmigrated rows. */
LMS.classSchedule = function (cls) {
  if (!cls) return [];
  if (Array.isArray(cls.schedule)) return cls.schedule;
  if (typeof cls.schedule === 'string' && cls.schedule) {
    try {
      var parsed = JSON.parse(cls.schedule);
      if (Array.isArray(parsed)) return parsed;
    } catch (e) {
      // fall through to legacy fields
    }
  }
  return LMS.scheduleFromLegacy(cls.weekday, cls.start_time, cls.end_time);
};

/** { start, end } for the class on that date, or null when it has no slot that weekday. */
LMS.classTimeOn = function (cls, isoDate) {
  var day = LMS.weekdayName(isoDate);
  var list = LMS.classSchedule(cls);
  for (var i = 0; i < list.length; i++) {
    if (list[i].day === day) return { start: LMS.toStr(list[i].start), end: LMS.toStr(list[i].end) };
  }
  return null;
};

/** Most hand-set suspension windows one class can have in a period. */
LMS.MAX_SUSPENSION_WINDOWS = 10;

LMS.examPeriodActive = function (period) {
  return !!period && LMS.toStr(period.status) !== '취소';
};

LMS.examPeriodCovers = function (period, isoDate) {
  if (!LMS.examPeriodActive(period)) return false;
  return LMS.inRange(isoDate, LMS.toStr(period.start_date), LMS.toStr(period.end_date));
};

LMS.suspendedClassIds = function (period) {
  var raw = period ? period.suspended_class_ids : null;
  if (Array.isArray(raw)) return raw.map(LMS.toStr);
  return LMS.toStr(raw).split(',').map(function (s) { return s.trim(); }).filter(Boolean);
};

/** A JSON object column that may have been stored as text; {} when missing or unreadable. */
LMS.jsonMap = function (value) {
  var map = value;
  if (typeof map === 'string') {
    try {
      map = JSON.parse(map);
    } catch (e) {
      map = null;
    }
  }
  return map && typeof map === 'object' && !Array.isArray(map) ? map : {};
};

/** Last suspended day for a class in a period (the earliest end among its moved students' placements), or '' for the period end. */
LMS.classResumeDate = function (period, classId) {
  return LMS.toStr(LMS.jsonMap(period && period.class_resume_dates)[LMS.toStr(classId)]);
};

/** 직접 정한 휴강 구간 of a class: [{ from, to }], or null when the class follows its students' return dates. */
LMS.classSuspensionWindows = function (period, classId) {
  var list = LMS.jsonMap(period && period.class_windows)[LMS.toStr(classId)];
  return Array.isArray(list) ? list : null;
};

/**
 * Date ranges [{ from, to }] (inclusive, oldest first) in which the period suspends the class.
 * Hand-set windows win; otherwise the class is off from the period start to its last suspended day.
 * Both stay inside the period, and end the day before closed_on once the period is closed.
 */
LMS.classSuspendedRanges = function (period, classId) {
  var id = LMS.toStr(classId);
  if (!LMS.examPeriodActive(period) || LMS.suspendedClassIds(period).indexOf(id) === -1) return [];
  var start = LMS.toStr(period.start_date);
  var end = LMS.toStr(period.end_date);
  var closedOn = LMS.toStr(period.closed_on);
  var lastDay = closedOn && closedOn <= end ? LMS.addDays(closedOn, -1) : end;
  var windows = LMS.classSuspensionWindows(period, id) || [{ from: start, to: LMS.classResumeDate(period, id) || end }];
  return windows.map(function (w) {
    var from = LMS.toStr(w.from);
    var to = LMS.toStr(w.to);
    return { from: from < start ? start : from, to: to > lastDay ? lastDay : to };
  }).filter(function (w) { return w.from <= w.to; })
    .sort(function (a, b) { return a.from.localeCompare(b.from); });
};

/** Checked hand-set windows, oldest first: real dates inside the period that do not overlap. */
LMS.validateSuspensionWindows = function (period, windows) {
  if (!Array.isArray(windows) || !windows.length) throw new Error('휴강 구간을 한 개 이상 입력해 주세요.');
  if (windows.length > LMS.MAX_SUSPENSION_WINDOWS) {
    throw new Error('휴강 구간은 ' + LMS.MAX_SUSPENSION_WINDOWS + '개까지 넣을 수 있습니다.');
  }
  var list = windows.map(function (w) {
    var from = LMS.toStr(w && w.from);
    var to = LMS.toStr(w && w.to);
    if (!LMS.isIsoDate(from) || !LMS.isIsoDate(to)) throw new Error('휴강 시작일과 마지막 휴강일을 입력해 주세요.');
    if (to < from) throw new Error('마지막 휴강일이 휴강 시작일보다 빠릅니다.');
    if (from < LMS.toStr(period.start_date) || to > LMS.toStr(period.end_date)) {
      throw new Error('휴강 구간은 시험대비 기간(' + period.start_date + '~' + period.end_date + ') 안이어야 합니다.');
    }
    return { from: from, to: to };
  }).sort(function (a, b) { return a.from.localeCompare(b.from); });
  list.forEach(function (w, i) {
    if (i && w.from <= list[i - 1].to) throw new Error('휴강 구간이 서로 겹칩니다.');
  });
  return list;
};

/** Exam period that suspends this regular class on the date, if any. */
LMS.classSuspensionOn = function (cls, isoDate, examPeriods) {
  var id = LMS.toStr(cls && cls.class_id);
  return (examPeriods || []).filter(function (period) {
    return LMS.classSuspendedRanges(period, id).some(function (w) { return LMS.inRange(isoDate, w.from, w.to); });
  })[0] || null;
};

/** Inclusive date ranges overlap (blank end = open). */
LMS.rangesOverlap = function (aStart, aEnd, bStart, bEnd) {
  var as = LMS.toStr(aStart) || '0000-00-00';
  var ae = LMS.toStr(aEnd) || '9999-12-31';
  var bs = LMS.toStr(bStart) || '0000-00-00';
  var be = LMS.toStr(bEnd) || '9999-12-31';
  return as <= be && bs <= ae;
};

LMS.validateExamPeriodInput = function (data) {
  data = data || {};
  var title = LMS.toStr(data.title);
  if (!title) throw new Error('시험대비 기간 이름을 입력해 주세요.');
  var start = LMS.toStr(data.start_date);
  var end = LMS.toStr(data.end_date);
  if (!LMS.isIsoDate(start) || !LMS.isIsoDate(end)) throw new Error('시작일과 종료일을 입력해 주세요.');
  if (end < start) throw new Error('종료일이 시작일보다 빠릅니다.');
  if (LMS.daysBetween(start, end) > 62) throw new Error('시험대비 기간은 두 달을 넘을 수 없습니다.');
  var semester = LMS.toStr(data.exam_semester);
  var type = LMS.toStr(data.exam_type);
  if (type) LMS.assertEnum(type, LMS.SCHOOL_EXAM_TYPES, '시험 종류');
  return {
    exam_period_id: LMS.toStr(data.exam_period_id),
    title: title,
    start_date: start,
    end_date: end,
    exam_year: LMS.toStr(data.exam_year),
    exam_semester: semester,
    exam_type: type,
    memo: LMS.toStr(data.memo)
  };
};

/** Exam-prep class names are compared by this key; a period never holds two classes with the same one. */
LMS.examClassNameKey = function (name) {
  return LMS.toStr(name).replace(/\s+/g, ' ');
};

/** Array stored as JSON text or as an array; [] when blank or broken. */
LMS.jsonList = function (value) {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    try {
      var parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      return [];
    }
  }
  return [];
};

/** One-off cancelled meeting days on the class row: [{ date, reason, created_at }]. */
LMS.classCancelDates = function (cls) {
  return LMS.jsonList(cls && cls.cancel_dates).filter(function (c) {
    return c && LMS.isIsoDate(c.date);
  });
};

/** The class's single-day cancellation on the date, if any. */
LMS.classCancellationOn = function (cls, isoDate) {
  var list = LMS.classCancelDates(cls);
  for (var i = 0; i < list.length; i++) {
    if (LMS.toStr(list[i].date) === LMS.toStr(isoDate)) return list[i];
  }
  return null;
};

/**
 * Whether a class actually meets on the date: operating, has a slot that weekday,
 * exam classes only inside their period, special courses only inside start/end,
 * regular classes not suspended by an exam period.
 * An empty schedule means no meetings (unlike the legacy classMeetsOn).
 */
LMS.classMeetsOnDate = function (cls, isoDate, examPeriods) {
  if (!cls || LMS.toStr(cls.status) !== '운영') return false;
  if (!LMS.classTimeOn(cls, isoDate)) return false;
  if (LMS.classCancellationOn(cls, isoDate)) return false;
  var type = LMS.toStr(cls.class_type);
  if (type === '시험대비') {
    var period = LMS.findById(examPeriods || [], 'exam_period_id', cls.exam_period_id);
    if (!LMS.examPeriodCovers(period, isoDate)) return false;
    // Shared periods can be wider than one class: clamp to the class’s own range when set.
    var examStart = LMS.toStr(cls.start_date);
    var examEnd = LMS.toStr(cls.end_date);
    if (examStart && examEnd) return LMS.inRange(isoDate, examStart, examEnd);
    return true;
  }
  if (type === '특강') {
    var start = LMS.toStr(cls.start_date);
    var end = LMS.toStr(cls.end_date);
    if (!start || !end) return false;
    return LMS.inRange(isoDate, start, end);
  }
  return !LMS.classSuspensionOn(cls, isoDate, examPeriods);
};

/** Closest earlier date the class met (skipping suspensions), searching back limitDays. */
LMS.previousMeetingDateFor = function (cls, isoDate, examPeriods, limitDays) {
  var raw = LMS.toStr(isoDate);
  if (!LMS.isIsoDate(raw) || !LMS.classSchedule(cls).length) return '';
  var limit = limitDays || 90;
  var cur = LMS.addDays(raw, -1);
  for (var i = 0; i < limit; i++) {
    if (LMS.classMeetsOnDate(cls, cur, examPeriods)) return cur;
    cur = LMS.addDays(cur, -1);
  }
  return '';
};

/** Closest date on or after isoDate the class meets, searching forward limitDays. */
LMS.nextMeetingDateFor = function (cls, isoDate, examPeriods, limitDays) {
  var raw = LMS.toStr(isoDate);
  if (!LMS.isIsoDate(raw) || !LMS.classSchedule(cls).length) return '';
  var limit = limitDays || 90;
  var cur = raw;
  for (var i = 0; i < limit; i++) {
    if (LMS.classMeetsOnDate(cls, cur, examPeriods)) return cur;
    cur = LMS.addDays(cur, 1);
  }
  return '';
};

LMS.classMeetingDatesFor = function (cls, start, end, examPeriods) {
  return LMS.datesInRange(start, end).filter(function (date) {
    return LMS.classMeetsOnDate(cls, date, examPeriods);
  });
};

/** Whether a student-class relation covers the date (regular or temporary). */
LMS.relActiveOn = function (rel, isoDate) {
  if (!rel) return false;
  var status = LMS.toStr(rel.status);
  var start = LMS.toStr(rel.start_date);
  var end = LMS.toStr(rel.end_date);
  if (status === '종료' && !end) return false;
  if (status !== '현재' && status !== '종료' && status !== '임시') return false;
  if (start && isoDate < start) return false;
  if (end && isoDate > end) return false;
  return true;
};

/** Grouping key for exam-period classes: normalized school + grade. */
LMS.schoolGroupKey = function (school, grade) {
  var s = LMS.toStr(school).replace(/\s+/g, '').replace(/학교$/, '');
  if (!s) return '';
  return s + '|' + LMS.toStr(grade);
};

LMS.splitHomeworkLines = function (text) {
  return LMS.toStr(text).split(/\n+/).map(function (line) {
    return line.replace(/^\s*[-*·]\s*/, '').trim();
  }).filter(Boolean);
};

/** Title of a homework line: "쎈: 80~83쪽" for a textbook, the text alone for 교재 외. */
LMS.homeworkTitle = function (bookName, text) {
  return LMS.toStr(bookName) ? LMS.toStr(bookName) + ': ' + LMS.toStr(text) : LMS.toStr(text);
};

LMS.joinHomeworkTitles = function (items) {
  return (items || []).map(function (item) {
    return LMS.toStr(item && item.title);
  }).filter(Boolean).join('\n');
};

/** Class-shared checklist item (no student_id). */
LMS.isClassHomeworkItem = function (it) {
  return !LMS.toStr(it && it.student_id);
};

/** Lessons.homework_replace_class is stored as 'Y' when the student skips class items. */
LMS.isHomeworkReplaceClass = function (value) {
  return LMS.toStr(value) === 'Y' || value === true;
};

/**
 * Effective homework items for one student: class items (unless replace) plus that student's
 * personal items. Other students' personal items are excluded.
 */
LMS.homeworkItemsForStudent = function (items, studentId, replaceClass) {
  var sid = LMS.toStr(studentId);
  var replace = LMS.isHomeworkReplaceClass(replaceClass);
  return (items || []).filter(function (it) {
    var owner = LMS.toStr(it && it.student_id);
    if (!owner) return !replace;
    return owner === sid;
  });
};

LMS.normalizeHomeworkReplaceClass = function (value) {
  return LMS.isHomeworkReplaceClass(value) ? 'Y' : '';
};

/** True for the 결석 mark of a lesson grade or homework check (LMS.ABSENT_MARK, or the word itself). */
LMS.isAbsentMark = function (value) {
  var raw = LMS.toStr(value).toUpperCase();
  return raw === LMS.ABSENT_MARK || raw === LMS.ABSENT_LABEL;
};

/** Letter stored on a homework check. Legacy 완료/미완료 map to A/C. The 결석 mark is not a grade: ''. */
LMS.homeworkGrade = function (value) {
  var raw = LMS.toStr(value);
  if (raw === '완료') return 'A';
  if (raw === '미완료') return 'C';
  return LMS.assignmentCode(raw);
};

/** Average of item points → A 90+, B 60+, otherwise C. */
LMS.assignmentGradeFromScore = function (score) {
  var n = Number(score);
  if (!isFinite(n)) return '';
  if (n >= LMS.ASSIGNMENT_BANDS.A) return 'A';
  if (n >= LMS.ASSIGNMENT_BANDS.B) return 'B';
  return 'C';
};

/**
 * Average the entered item grades. Ungraded values are left out.
 * Returns { grade, score, count }; grade is '' when nothing was entered.
 */
LMS.aggregateAssignmentGrades = function (grades) {
  var points = [];
  (grades || []).forEach(function (g) {
    var code = LMS.homeworkGrade(g);
    if (!code || LMS.ASSIGNMENT_POINTS[code] === undefined) return;
    points.push(LMS.ASSIGNMENT_POINTS[code]);
  });
  if (!points.length) return { grade: '', score: null, count: 0 };
  var sum = 0;
  points.forEach(function (p) { sum += p; });
  var score = sum / points.length;
  return { grade: LMS.assignmentGradeFromScore(score), score: score, count: points.length };
};

/** Done items count as A (100) and the rest as C (50), then the same average bands. */
LMS.assignmentGradeFromChecks = function (doneCount, totalCount) {
  var total = Number(totalCount) || 0;
  if (total <= 0) return '';
  var done = Number(doneCount) || 0;
  if (done < 0) done = 0;
  if (done > total) done = total;
  var grades = [];
  var i;
  for (i = 0; i < done; i++) grades.push('A');
  for (i = done; i < total; i++) grades.push('C');
  return LMS.aggregateAssignmentGrades(grades).grade;
};

/** 숙제 완료: only grade A (legacy 완료 included). B, C, ungraded and unknown values are not done. */
LMS.isHomeworkDone = function (grade) {
  return LMS.homeworkGrade(grade) === 'A';
};

/**
 * Board tone for one homework grade letter (or empty / 미확인).
 * Screens paint this as-is: ok (A), warn (B), danger (C), muted (미입력).
 */
LMS.homeworkGradeTone = function (grade) {
  var code = LMS.homeworkGrade(grade);
  if (!code) return 'muted';
  if (LMS.isHomeworkDone(code)) return 'ok';
  return code === 'C' ? 'danger' : 'warn';
};

/**
 * 숙제 완료율 over homework check rows. Ungraded cells have no row and are left out;
 * callers pass only rows of students who were in the item's class on its lesson date.
 * rate is the rounded share (%) of graded items that are 숙제 완료 (A).
 * Returns { done, checked, rate }; rate is null when nothing was graded.
 */
LMS.homeworkRate = function (cells) {
  var checked = 0;
  var done = 0;
  (cells || []).forEach(function (c) {
    var code = LMS.homeworkGrade(c && c.status);
    if (!code) return;
    checked += 1;
    if (LMS.isHomeworkDone(code)) done += 1;
  });
  return { done: done, checked: checked, rate: checked ? Math.round((done / checked) * 100) : null };
};

/**
 * 숙제 평균 점수 over the same homework check rows as LMS.homeworkRate: the rounded average
 * of item points (LMS.ASSIGNMENT_POINTS, A 100, B 75, C 50). null when nothing was graded.
 */
LMS.homeworkAverage = function (cells) {
  var checked = 0;
  var sum = 0;
  (cells || []).forEach(function (c) {
    var code = LMS.homeworkGrade(c && c.status);
    if (!code) return;
    checked += 1;
    sum += LMS.ASSIGNMENT_POINTS[code];
  });
  return checked ? Math.round(sum / checked) : null;
};

/**
 * 숙제 통계 for a set of check rows: 숙제 완료율, 숙제 평균 점수, and a tone on each cell.
 * Prefer this over calling homeworkRate / homeworkAverage / homeworkGradeTone separately.
 */
LMS.homeworkStats = function (cells) {
  var list = (cells || []).map(function (c) {
    var row = c && typeof c === 'object' ? c : { status: c };
    return Object.assign({}, row, { tone: LMS.homeworkGradeTone(row.status) });
  });
  var rateInfo = LMS.homeworkRate(list);
  return {
    cells: list,
    done: rateInfo.done,
    checked: rateInfo.checked,
    rate: rateInfo.rate,
    average: LMS.homeworkAverage(list)
  };
};

/** 출석률 (%): lesson records that are not 결석 over all records. null when there are none. */
LMS.attendanceRate = function (lessons) {
  var rows = lessons || [];
  if (!rows.length) return null;
  var present = rows.filter(function (l) { return LMS.toStr(l.attendance) !== '결석'; }).length;
  return Math.round((present / rows.length) * 100);
};

LMS.addDays = function (isoDate, delta) {
  var parts = LMS.toStr(isoDate).split('-');
  var d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  d.setDate(d.getDate() + delta);
  var mm = String(d.getMonth() + 1);
  var dd = String(d.getDate());
  if (mm.length < 2) mm = '0' + mm;
  if (dd.length < 2) dd = '0' + dd;
  return d.getFullYear() + '-' + mm + '-' + dd;
};

LMS.monthRange = function (year, month) {
  var y = Number(year);
  var m = Number(month);
  var start = y + '-' + LMS.pad2(m) + '-01';
  var last = new Date(y, m, 0).getDate();
  var end = y + '-' + LMS.pad2(m) + '-' + LMS.pad2(last);
  return { start: start, end: end };
};

LMS.pad2 = function (n) {
  var s = String(n);
  return s.length < 2 ? '0' + s : s;
};

LMS.inRange = function (isoDate, start, end) {
  var v = LMS.toStr(isoDate);
  if (start && v < start) return false;
  if (end && v > end) return false;
  return true;
};

LMS.isTime = function (v) {
  return /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(LMS.toStr(v));
};

LMS.nextGrade = function (grade) {
  var i = LMS.GRADE_OPTIONS.indexOf(LMS.toStr(grade));
  if (i < 0) return '';
  var next = LMS.GRADE_OPTIONS[i + 1];
  if (!next || next === '기타') return '';
  return next;
};

LMS.datesInRange = function (start, end) {
  var dates = [];
  var cur = LMS.toStr(start);
  var last = LMS.toStr(end);
  if (!LMS.isIsoDate(cur) || !LMS.isIsoDate(last) || cur > last) return dates;
  while (cur <= last) {
    dates.push(cur);
    cur = LMS.addDays(cur, 1);
  }
  return dates;
};

LMS.weekRange = function (isoDate) {
  var raw = LMS.toStr(isoDate);
  if (!LMS.isIsoDate(raw)) return { start: '', end: '' };
  var parts = raw.split('-');
  var d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  var day = d.getDay();
  var mondayOffset = day === 0 ? -6 : 1 - day;
  var start = LMS.addDays(raw, mondayOffset);
  return { start: start, end: LMS.addDays(start, 6) };
};

LMS.isYearMonth = function (v) {
  return /^\d{4}-\d{2}$/.test(LMS.toStr(v));
};

/** Normalize a date/anchor into the storage key for a plan period. */
LMS.normalizePlanPeriodKey = function (periodType, value) {
  var type = LMS.toStr(periodType);
  var raw = LMS.toStr(value);
  if (type === '일간') {
    if (!LMS.isIsoDate(raw)) {
      throw new Error('일간 계획 날짜 형식이 올바르지 않습니다. YYYY-MM-DD로 입력해 주세요.');
    }
    return raw;
  }
  if (type === '주간') {
    if (!LMS.isIsoDate(raw)) {
      throw new Error('주간 계획 기준일 형식이 올바르지 않습니다. YYYY-MM-DD로 입력해 주세요.');
    }
    return LMS.weekRange(raw).start;
  }
  if (type === '월간') {
    if (LMS.isYearMonth(raw)) return raw;
    if (LMS.isIsoDate(raw)) return raw.slice(0, 7);
    throw new Error('월간 계획 연월 형식이 올바르지 않습니다. YYYY-MM로 입력해 주세요.');
  }
  throw new Error('계획 기간 종류가 올바르지 않습니다.');
};

LMS.planPeriodRange = function (periodType, periodKey) {
  var type = LMS.toStr(periodType);
  var key = LMS.normalizePlanPeriodKey(type, periodKey);
  if (type === '일간') return { start: key, end: key, period_key: key };
  if (type === '주간') {
    var week = LMS.weekRange(key);
    return { start: week.start, end: week.end, period_key: week.start };
  }
  var parts = key.split('-');
  var range = LMS.monthRange(parts[0], parts[1]);
  return { start: range.start, end: range.end, period_key: key };
};

LMS.formatPlanPeriodLabel = function (periodType, periodKey) {
  var type = LMS.toStr(periodType);
  var meta = LMS.planPeriodRange(type, periodKey);
  if (type === '일간') return LMS.formatKoreanDate(meta.period_key);
  if (type === '주간') {
    return LMS.formatKoreanDate(meta.start) + ' ~ ' + LMS.formatKoreanDate(meta.end);
  }
  var ym = meta.period_key.split('-');
  return Number(ym[0]) + '년 ' + Number(ym[1]) + '월';
};

LMS.buildRegularClassEvents = function (classes, start, end, examPeriods) {
  var events = [];
  var dates = LMS.datesInRange(start, end);
  (classes || []).forEach(function (cls) {
    if (LMS.toStr(cls.status) !== '운영') return;
    dates.forEach(function (date) {
      if (!LMS.classMeetsOnDate(cls, date, examPeriods)) return;
      var slot = LMS.classTimeOn(cls, date) || {};
      events.push({
        event_type: (function () {
          var t = LMS.toStr(cls.class_type);
          if (t === '시험대비' || t === '특강') return t;
          return '정규';
        })(),
        date: date,
        start_time: LMS.toStr(slot.start),
        end_time: LMS.toStr(slot.end),
        class_id: cls.class_id,
        class_name: cls.class_name,
        title: cls.class_name,
        teacher: LMS.toStr(cls.teacher)
      });
    });
  });
  return events;
};

/** Student-level stats use this 100-point scale. One test's raw score stays as entered. */
LMS.normalizedScore = function (score, maxScore) {
  var max = LMS.toNum(maxScore);
  var s = LMS.toNum(score);
  if (max === null || max <= 0) return null;
  if (s === null) return null;
  return (s / max) * 100;
};

LMS.formatScoreDisplay = function (testStatus, score, maxScore) {
  if (LMS.toStr(testStatus) !== '실시') return '미실시';
  var s = LMS.toNum(score);
  var m = LMS.toNum(maxScore);
  if (s === null || m === null) return '미실시';
  return s + ' / ' + m;
};

LMS.formatAverageDisplay = function (avg) {
  if (avg === null || avg === undefined || !isFinite(Number(avg))) return '-';
  return (Math.round(Number(avg) * 10) / 10).toFixed(1);
};

/** Raw scores only when every conducted test shares the same max; otherwise not comparable. */
LMS.collectRawScoresForStats = function (lessons) {
  var entries = [];
  (lessons || []).forEach(function (row) {
    if (LMS.toStr(row.test_status) !== '실시') return;
    var s = LMS.toNum(row.test_score);
    var m = LMS.toNum(row.test_max_score);
    if (s === null || m === null || m <= 0) return;
    entries.push({ score: s, max: m });
  });
  if (!entries.length) {
    return { scores: [], max_score: null, comparable: true, test_count: 0 };
  }
  var max0 = entries[0].max;
  for (var i = 1; i < entries.length; i++) {
    if (entries[i].max !== max0) {
      return { scores: [], max_score: null, comparable: false, test_count: entries.length };
    }
  }
  return {
    scores: entries.map(function (e) { return e.score; }),
    max_score: max0,
    comparable: true,
    test_count: entries.length
  };
};

/** 100-point scores for every conducted test, including tests whose max scores differ. */
LMS.collectNormalizedScores = function (lessons) {
  var scores = [];
  (lessons || []).forEach(function (row) {
    if (LMS.toStr(row.test_status) !== '실시') return;
    var n = LMS.normalizedScore(row.test_score, row.test_max_score);
    if (n === null) return;
    scores.push(n);
  });
  return scores;
};

LMS.averageOf = function (values) {
  if (!values || !values.length) return null;
  var sum = 0;
  values.forEach(function (v) { sum += v; });
  return sum / values.length;
};

LMS.median = function (values) {
  if (!values || !values.length) return null;
  var sorted = values.slice().sort(function (a, b) { return a - b; });
  var mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
};

LMS.computeScoreStats = function (scores) {
  var list = scores || [];
  var avg = LMS.averageOf(list);
  var med = LMS.median(list);
  var high = list.length ? Math.max.apply(null, list) : null;
  var low = list.length ? Math.min.apply(null, list) : null;
  return {
    count: list.length,
    average: avg,
    median: med,
    high: high,
    low: low,
    average_display: LMS.formatAverageDisplay(avg),
    median_display: LMS.formatAverageDisplay(med),
    high_display: LMS.formatAverageDisplay(high),
    low_display: LMS.formatAverageDisplay(low)
  };
};

/** With `lesson`, only students who sat the same paper (LMS.lessonTestPaper key) are averaged. */
LMS.computeDailyClassTestAverage = function (lessons, lesson) {
  if (lesson) {
    var paperKey = LMS.lessonTestPaper(lesson).key;
    lessons = (lessons || []).filter(function (row) {
      return LMS.lessonTestPaper(row).key === paperKey;
    });
  }
  var collected = LMS.collectRawScoresForStats(lessons);
  if (!collected.comparable) {
    return {
      test_count: collected.test_count,
      test_average: null,
      test_median: null,
      test_high: null,
      test_low: null,
      test_max_score: null,
      comparable: false,
      test_average_display: '-',
      test_median_display: '-',
      test_high_display: '-',
      test_low_display: '-'
    };
  }
  var stats = LMS.computeScoreStats(collected.scores);
  return {
    test_count: collected.test_count || stats.count,
    test_average: stats.average,
    test_median: stats.median,
    test_high: stats.high,
    test_low: stats.low,
    test_max_score: collected.max_score,
    comparable: true,
    test_average_display: stats.average_display,
    test_median_display: stats.median_display,
    test_high_display: stats.high_display,
    test_low_display: stats.low_display
  };
};

LMS.detectLearningSignals = function (lessons) {
  var rows = (lessons || []).slice().sort(function (a, b) {
    return LMS.toStr(a.lesson_date).localeCompare(LMS.toStr(b.lesson_date));
  });
  var signals = [];

  var consecC = 0;
  for (var i = rows.length - 1; i >= 0; i--) {
    var low = LMS.assignmentCode(rows[i].assignment_completion);
    if (low === 'C') {
      consecC += 1;
      if (consecC >= 2) {
        signals.push({
          code: 'assignment_low_streak',
          label: '과제 이행률 C 2회 연속'
        });
        break;
      }
    } else {
      break;
    }
  }

  var consecLow = 0;
  for (var j = rows.length - 1; j >= 0; j--) {
    var conc = LMS.toStr(rows[j].concentration);
    if (conc === 'D' || conc === 'ABSENT') {
      consecLow += 1;
      if (consecLow >= 2) {
        signals.push({
          code: 'concentration_low_streak',
          label: '집중도 저하 2회 연속'
        });
        break;
      }
    } else {
      break;
    }
  }

  var testLessons = rows.filter(function (row) {
    return LMS.toStr(row.test_status) === '실시' &&
      LMS.normalizedScore(row.test_score, row.test_max_score) !== null;
  });
  if (testLessons.length >= 6) {
    var recent = testLessons.slice(-3);
    var previous = testLessons.slice(-6, -3);
    var recentAvg = LMS.averageOf(recent.map(function (row) {
      return LMS.normalizedScore(row.test_score, row.test_max_score);
    }));
    var prevAvg = LMS.averageOf(previous.map(function (row) {
      return LMS.normalizedScore(row.test_score, row.test_max_score);
    }));
    if (prevAvg !== null && recentAvg !== null && prevAvg > 0) {
      var dropPct = ((prevAvg - recentAvg) / prevAvg) * 100;
      if (dropPct >= 10) {
        signals.push({
          code: 'test_score_drop',
          label: '최근 시험 평균 ' + Math.round(dropPct) + '% 하락'
        });
      }
    }
  }

  return signals;
};

/**
 * Warning badges for a student: existing learning signals plus absences, missing homework
 * and a long gap since the last counseling note.
 * ctx: { today, homeworkDates: [{ date, incomplete: bool }], lastCounselDate, enrollmentDate }
 */
LMS.studentBadges = function (lessons, ctx) {
  ctx = ctx || {};
  var rows = (lessons || []).slice().sort(function (a, b) {
    return LMS.toStr(a.lesson_date).localeCompare(LMS.toStr(b.lesson_date));
  });
  var badges = [];
  var absentStreak = 0;
  for (var i = rows.length - 1; i >= 0 && LMS.toStr(rows[i].attendance) === '결석'; i--) absentStreak += 1;
  if (absentStreak >= 2) badges.push({ code: 'absent_streak', label: '결석 ' + absentStreak + '회 연속', tone: 'danger' });

  LMS.detectLearningSignals(rows).forEach(function (sig) {
    // A low-concentration streak made of absences is already covered above.
    if (sig.code === 'concentration_low_streak' && absentStreak >= 2) return;
    badges.push({ code: sig.code, label: sig.label, tone: sig.code === 'test_score_drop' ? 'warn' : 'danger' });
  });

  var hw = (ctx.homeworkDates || []).slice().sort(function (a, b) {
    return LMS.toStr(a.date).localeCompare(LMS.toStr(b.date));
  }).slice(-3);
  var missing = hw.filter(function (h) { return h.incomplete; }).length;
  if (hw.length >= 2 && missing >= 2) {
    badges.push({ code: 'homework_missing', label: '숙제 미완료 ' + missing + '회 (최근 ' + hw.length + '회 중)', tone: 'warn' });
  }

  var today = LMS.toStr(ctx.today);
  var enrolled = LMS.toStr(ctx.enrollmentDate);
  if (today && enrolled && LMS.daysBetween(enrolled, today) >= 60) {
    var last = LMS.toStr(ctx.lastCounselDate);
    var gap = last ? LMS.daysBetween(last, today) : null;
    if (gap === null || gap >= 60) {
      badges.push({ code: 'counsel_gap', label: last ? '상담 ' + gap + '일 전' : '상담 기록 없음', tone: 'muted' });
    }
  }
  return badges;
};

LMS.computeClassSessionTestStats = LMS.computeDailyClassTestAverage;

LMS.assignmentCode = function (v) {
  var s = LMS.toStr(v).toUpperCase();
  if (!s) return '';
  var c = s.charAt(0);
  var code = LMS.OLD_ASSIGNMENT[c] || c;
  if (LMS.ASSIGNMENT.indexOf(code) === -1) return '';
  if (s.length === 1 || /[^A-Z]/.test(s.charAt(1))) return code;
  return '';
};

LMS.assignmentLabel = function (code, settings) {
  if (LMS.isAbsentMark(code)) return LMS.ABSENT_LABEL;
  var c = LMS.assignmentCode(code);
  if (!c) return '-';
  settings = settings || {};
  var range = settings['assignment_' + c] || LMS.DEFAULT_SETTINGS['assignment_' + c] || '';
  return range ? c + '(' + range + ')' : c;
};

LMS.concentrationLabel = function (v) {
  var s = LMS.toStr(v);
  if (!s) return '-';
  if (s === 'ABSENT' || s === '결석') return '결석';
  return s;
};

LMS.lessonKey = function (date, studentId, classId) {
  return LMS.toStr(date) + '|' + LMS.toStr(studentId) + '|' + LMS.toStr(classId);
};

LMS.sessionKey = function (date, classId) {
  return LMS.toStr(date) + '|' + LMS.toStr(classId);
};

/**
 * Progress per textbook of a class session or student lesson: [{ book_id, name, text }], blank texts
 * left out. name is the book's name at the time, so a record reads the same after the book is deleted.
 * Empty when the progress was written as one text.
 */
LMS.bookProgressList = function (value) {
  return LMS.jsonList(value).map(function (p) {
    return { book_id: LMS.toStr(p && p.book_id), name: LMS.toStr(p && p.name), text: LMS.toStr(p && p.text) };
  }).filter(function (p) { return p.book_id && p.text; });
};

/** The one-line progress derived from the per-textbook list: "교재A: … · 교재B: …". */
LMS.bookProgressText = function (list) {
  return LMS.bookProgressList(list).map(function (p) {
    return p.name + ': ' + p.text.replace(/\s+/g, ' ');
  }).join(' · ');
};

/** Progress over time, repeats skipped. Each textbook has its own line of progress; one-text rows share one. */
/**
 * The one-text class progress inside a student lesson's progress: all of it without own books, none
 * when the own books replace the class progress, else the text before the own books were added.
 */
LMS.classPartOfProgress = function (row, own) {
  var text = LMS.toStr(row && row.progress);
  if (!own || !own.length) return text;
  if (LMS.toStr(row.progress_own) === 'Y') return '';
  var ownText = LMS.bookProgressText(own);
  if (text === ownText) return '';
  var tail = ' · ' + ownText;
  return text.slice(-tail.length) === tail ? text.slice(0, -tail.length) : text;
};

LMS.uniqProgress = function (lessons) {
  var ordered = (lessons || []).slice().sort(function (a, b) {
    return LMS.toStr(a.lesson_date).localeCompare(LMS.toStr(b.lesson_date));
  });
  var groups = [];
  var add = function (bookId, name, text) {
    var p = LMS.toStr(text).replace(/\s+/g, ' ');
    if (!p) return;
    var group = groups.filter(function (g) { return g.book_id === bookId; })[0];
    if (!group) {
      group = { book_id: bookId, name: name, items: [] };
      groups.push(group);
    }
    group.name = name;
    if (group.items[group.items.length - 1] !== p) group.items.push(p);
  };
  ordered.forEach(function (row) {
    // A student's own books (개별 교재) keep their own lines next to the class progress.
    var own = LMS.bookProgressList(row.own_book_progress);
    var books = LMS.bookProgressList(row.book_progress).filter(function (b) {
      return !own.some(function (o) { return o.book_id === b.book_id; });
    });
    if (!books.length) add('', '', LMS.classPartOfProgress(row, own));
    books.forEach(function (b) { add(b.book_id, b.name, b.text); });
    own.forEach(function (b) { add(b.book_id, b.name, b.text); });
  });
  return groups.map(function (g) {
    return (g.book_id ? g.name + ': ' : '') + g.items.join(' → ');
  }).join(' · ');
};

LMS.collectSpecialNotes = function (lessons) {
  var ordered = (lessons || []).slice().sort(function (a, b) {
    return LMS.toStr(a.lesson_date).localeCompare(LMS.toStr(b.lesson_date));
  });
  var notes = [];
  ordered.forEach(function (row) {
    var n = LMS.toStr(row.special_note);
    if (!n) return;
    var parts = LMS.toStr(row.lesson_date).split('-');
    var label = parts.length === 3 ? Number(parts[1]) + '/' + Number(parts[2]) : row.lesson_date;
    notes.push({ date: row.lesson_date, label: label, text: n });
  });
  return notes;
};

LMS.summarizeLessonStats = function (lessons) {
  var rows = (lessons || []).slice().sort(function (a, b) {
    return LMS.toStr(a.lesson_date).localeCompare(LMS.toStr(b.lesson_date));
  });

  var present = 0;
  var absent = 0;
  var assign = { A: 0, B: 0, C: 0 };
  var conc = { A: 0, B: 0, C: 0, D: 0, ABSENT: 0 };

  rows.forEach(function (row) {
    if (LMS.toStr(row.attendance) === '결석') absent += 1;
    else present += 1;

    var ac = LMS.assignmentCode(row.assignment_completion);
    if (ac) assign[ac] += 1;

    var cv = LMS.toStr(row.concentration);
    if (cv === '결석') cv = 'ABSENT';
    if (conc[cv] !== undefined) conc[cv] += 1;
  });

  var scoreStats = LMS.computeScoreStats(LMS.collectNormalizedScores(rows));

  return {
    total_lessons: rows.length,
    present_count: present,
    absent_count: absent,
    test_count: scoreStats.count,
    test_average: scoreStats.average,
    test_median: scoreStats.median,
    test_high: scoreStats.high,
    test_low: scoreStats.low,
    assignment_A: assign.A,
    assignment_B: assign.B,
    assignment_C: assign.C,
    concentration_A: conc.A,
    concentration_B: conc.B,
    concentration_C: conc.C,
    concentration_D: conc.D,
    concentration_ABSENT: conc.ABSENT,
    progress_summary: LMS.uniqProgress(rows),
    special_notes: LMS.collectSpecialNotes(rows),
    test_average_display: scoreStats.average_display,
    test_median_display: scoreStats.median_display,
    test_high_display: scoreStats.high_display,
    test_low_display: scoreStats.low_display
  };
};

LMS.computeMonthlyStats = function (lessons, studentId, year, month) {
  var range = LMS.monthRange(year, month);
  var rows = (lessons || []).filter(function (row) {
    return LMS.toStr(row.student_id) === LMS.toStr(studentId) &&
      LMS.inRange(row.lesson_date, range.start, range.end);
  });
  return Object.assign(LMS.summarizeLessonStats(rows), {
    student_id: studentId,
    year: Number(year),
    month: Number(month)
  });
};

LMS.concentrationSummary = function (stats) {
  var a = stats.concentration_A || 0;
  var b = stats.concentration_B || 0;
  var c = stats.concentration_C || 0;
  var d = stats.concentration_D || 0;
  if (a + b + c + d === 0) return '수업 집중도 기록은 충분하지 않습니다.';
  if (a >= b + c + d) return '수업 집중도는 전반적으로 매우 양호했습니다.';
  if (a + b >= c + d) return '수업 집중도는 전반적으로 양호했습니다.';
  return '수업 집중도에 기복이 있었습니다.';
};

LMS.formatDailyTestLine = function (lesson) {
  lesson = lesson || {};
  var testLine = LMS.formatScoreDisplay(lesson.test_status, lesson.test_score, lesson.test_max_score);
  if (LMS.toStr(lesson.test_status) === '실시' && LMS.toStr(lesson.test_difficulty)) {
    testLine += ' (난이도: ' + lesson.test_difficulty + ')';
  }
  return testLine;
};

LMS.formatClassTestStatsLine = function (classStats) {
  if (!classStats || !classStats.test_count) return '';
  return '(반 평균 ' + classStats.test_average_display +
    ' · 중간값 ' + classStats.test_median_display +
    ' · 최고 ' + classStats.test_high_display +
    ' · 최저 ' + classStats.test_low_display + ')';
};

LMS.buildDailyReport = function (lesson, student, settings, classStats, classNotice, itemGrades) {
  settings = settings || {};
  student = student || {};
  lesson = lesson || {};
  classNotice = LMS.toStr(classNotice);
  var greeting = settings.report_greeting || LMS.DEFAULT_SETTINGS.report_greeting;
  var closing = settings.report_closing || LMS.DEFAULT_SETTINGS.report_closing;
  var teacher = settings.teacher_name || LMS.DEFAULT_SETTINGS.teacher_name;
  var contact = settings.contact || LMS.DEFAULT_SETTINGS.contact;
  var name = student.name || '학생';

  var homework = LMS.toStr(lesson.homework);
  var hwLines = homework
    ? homework.split(/\n+/).map(function (line) {
      var t = line.trim();
      if (!t) return '';
      return t.indexOf('-') === 0 ? t : '- ' + t;
    }).filter(Boolean).join('\n')
    : '-';

  var lines = [
    '<' + LMS.formatKoreanDate(lesson.lesson_date) + '>',
    greeting,
    '오늘 ' + name + ' 학생 학습 알림입니다.'
  ];
  var absent = LMS.toStr(lesson.attendance) === '결석';
  if (absent) lines.push('오늘 수업에 결석했습니다.');
  lines.push('');
  lines.push('1. 테스트: ' + (absent ? LMS.ABSENT_LABEL : LMS.formatDailyTestLine(lesson)));

  var scope = LMS.toStr(lesson.test_scope);
  if (scope) lines.push('   범위: ' + scope);

  if (LMS.toStr(lesson.test_status) === '실시' && classStats && classStats.test_count) {
    lines.push('   ' + LMS.formatClassTestStatsLine(classStats));
  }

  lines.push('2. 과제 이행률: ' + (absent ? LMS.ABSENT_LABEL : LMS.assignmentLabel(lesson.assignment_completion, settings)));
  (absent ? [] : (itemGrades || [])).forEach(function (item) {
    var grade = LMS.homeworkGrade(item && item.grade);
    var title = LMS.toStr(item && item.title);
    if (!grade || !title) return;
    lines.push('   - ' + title + ': ' + grade);
  });
  lines.push('3. 학습 진도: ' + (LMS.toStr(lesson.progress) || '-'));
  lines.push('4. 과제 안내:');
  lines.push(hwLines);

  var section = 5;
  var studentNotice = LMS.toStr(lesson.student_notice);
  var feedback = LMS.toStr(lesson.special_note);
  if (classNotice) {
    lines.push(section + '. 공지사항: ' + classNotice);
    section += 1;
  }
  if (studentNotice) {
    lines.push(section + '. 개별 공지: ' + studentNotice);
    section += 1;
  }
  if (feedback) {
    lines.push(section + '. 학생 피드백: ' + feedback);
  }

  lines.push('');
  closing.split('\n').forEach(function (row) { lines.push(row); });
  lines.push('');
  lines.push(teacher + ' 드림');
  lines.push('연락처: ' + contact);
  return lines.join('\n');
};

LMS.isMonthlyReportConfirmed = function (report) {
  return LMS.toStr(report && report.status) === '확정';
};

/** A confirmed report keeps its text; only its status may change (확정 취소 → 임시). */
LMS.assertMonthlyReportWritable = function (existing, text) {
  if (LMS.isMonthlyReportConfirmed(existing) && LMS.toStr(existing.report_text) !== LMS.toStr(text)) {
    throw new Error('확정된 월간 보고서는 고칠 수 없습니다. 확정을 취소한 뒤 고쳐 주세요.');
  }
  return existing;
};

LMS.buildMonthlyReport = function (stats, student, settings) {
  student = student || {};
  stats = stats || {};
  var month = stats.month;
  var name = student.name || '학생';
  var lines = [];
  lines.push(name + ' 학생 ' + month + '월 학습 보고서입니다.');
  lines.push('');
  lines.push(month + '월 한 달간 총 ' + (stats.total_lessons || 0) + '회 수업에 참여했습니다. (출석 ' +
    (stats.present_count || 0) + '회, 결석 ' + (stats.absent_count || 0) + '회)');

  if (stats.test_count) {
    lines.push('테스트는 ' + stats.test_count + '회 실시되었고, 100점 환산 평균은 ' +
      stats.test_average_display + '점입니다. (중간값 ' + stats.test_median_display +
      '점, 최고 ' + stats.test_high_display + '점, 최저 ' + stats.test_low_display + '점)');
  } else {
    lines.push('이번 달 실시된 테스트는 없습니다.');
  }

  lines.push('과제 이행률은 ' + LMS.ASSIGNMENT.map(function (g) {
    return g + ' ' + (stats['assignment_' + g] || 0) + '회';
  }).join(', ') + (stats.absent_count ? ' (결석 ' + stats.absent_count + '회 제외)' : '') + '였습니다.');
  lines.push(LMS.concentrationSummary(stats));

  if (stats.progress_summary) {
    lines.push('학습 진도는 ' + stats.progress_summary + '까지 진행했습니다.');
  }

  if (stats.special_notes && stats.special_notes.length) {
    lines.push('');
    lines.push('학생 피드백:');
    stats.special_notes.forEach(function (n) {
      lines.push('- ' + n.label + ' ' + n.text);
    });
  }

  return lines.join('\n');
};

LMS.assertEnum = function (value, allowed, fieldLabel, optional) {
  var s = LMS.toStr(value);
  if (!s) {
    if (optional) return '';
    throw new Error(fieldLabel + '을(를) 입력해 주세요.');
  }
  if (allowed.indexOf(s) === -1) {
    throw new Error(fieldLabel + ' 값이 올바르지 않습니다.');
  }
  return s;
};

LMS.validateStudentInput = function (data, isUpdate) {
  data = data || {};
  if (isUpdate && LMS.isBlank(data.student_id)) {
    throw new Error('학생 정보를 찾을 수 없습니다.');
  }
  var name = LMS.toStr(data.name);
  if (!name) throw new Error('학생 이름을 입력해 주세요.');
  var grade = LMS.toStr(data.grade) || '기타';
  if (LMS.GRADE_OPTIONS.indexOf(grade) === -1) grade = '기타';
  var status = LMS.toStr(data.status) || '재원';
  LMS.assertEnum(status, LMS.STUDENT_STATUS, '학생 상태');
  var enrollment = LMS.toStr(data.enrollment_date);
  if (enrollment && !LMS.isIsoDate(enrollment)) {
    throw new Error('등록일 형식이 올바르지 않습니다. YYYY-MM-DD로 입력해 주세요.');
  }
  return {
    student_id: LMS.toStr(data.student_id),
    name: name,
    grade: grade,
    school: LMS.toStr(data.school),
    student_phone: LMS.toStr(data.student_phone),
    parent_phone: LMS.toStr(data.parent_phone),
    enrollment_date: enrollment,
    status: status,
    memo: LMS.toStr(data.memo)
  };
};

LMS.validateClassInput = function (data, isUpdate) {
  data = data || {};
  if (isUpdate && LMS.isBlank(data.class_id)) {
    throw new Error('반 정보를 찾을 수 없습니다.');
  }
  var className = LMS.toStr(data.class_name);
  if (!className) throw new Error('반 이름을 입력해 주세요.');
  var status = LMS.toStr(data.status) || '운영';
  LMS.assertEnum(status, LMS.CLASS_STATUS, '반 상태');
  var semester = LMS.toStr(data.semester);
  if (semester && ['1', '2'].indexOf(semester) === -1) {
    throw new Error('학기는 1 또는 2여야 합니다.');
  }
  var has = function (key) {
    return Object.prototype.hasOwnProperty.call(data, key) && data[key] !== undefined;
  };
  var out = {
    class_id: LMS.toStr(data.class_id),
    school_year: LMS.toStr(data.school_year),
    semester: semester,
    grade: LMS.toStr(data.grade),
    class_name: className,
    teacher: LMS.toStr(data.teacher),
    textbook: LMS.toStr(data.textbook),
    class_homework: LMS.toStr(data.class_homework),
    memo: LMS.toStr(data.memo),
    status: status
  };
  // A form that does not show the progress must not blank what the lesson records keep there.
  if (has('current_progress') || !isUpdate) out.current_progress = LMS.toStr(data.current_progress);
  // Schedule is the source of truth; weekday/start/end are derived for legacy readers.
  // Updates that send neither leave the stored schedule untouched.
  if (has('schedule') || has('weekday') || !isUpdate) {
    var schedule;
    if (has('schedule')) {
      schedule = LMS.normalizeSchedule(data.schedule);
    } else {
      var start = LMS.normalizeTime(data.start_time);
      var end = LMS.normalizeTime(data.end_time);
      if (start === null) throw new Error('시작 시간 형식이 올바르지 않습니다.');
      if (end === null) throw new Error('종료 시간 형식이 올바르지 않습니다.');
      schedule = LMS.normalizeSchedule(LMS.scheduleFromLegacy(data.weekday, start, end));
      out.schedule_from_legacy = true;
    }
    var summary = LMS.scheduleSummary(schedule);
    out.schedule = schedule;
    out.weekday = summary.weekday;
    out.start_time = summary.start_time;
    out.end_time = summary.end_time;
  }
  if (has('class_type') || !isUpdate) {
    var classType = LMS.toStr(data.class_type) || '정규';
    LMS.assertEnum(classType, LMS.CLASS_TYPES, '반 종류');
    out.class_type = classType;
  }
  var resolvedType = out.class_type;
  if (resolvedType === '특강' || resolvedType === '시험대비') {
    var rangeLabel = resolvedType === '특강' ? '특강' : '시험대비';
    var rangeStart = LMS.toStr(data.start_date);
    var rangeEnd = LMS.toStr(data.end_date);
    if (!LMS.isIsoDate(rangeStart) || !LMS.isIsoDate(rangeEnd)) {
      throw new Error(rangeLabel + ' 시작일과 종료일을 입력해 주세요.');
    }
    if (rangeStart > rangeEnd) throw new Error(rangeLabel + ' 종료일은 시작일 이후여야 합니다.');
    out.start_date = rangeStart;
    out.end_date = rangeEnd;
  } else if (resolvedType) {
    out.start_date = '';
    out.end_date = '';
  } else if (has('start_date') || has('end_date')) {
    var legacyStart = LMS.toStr(data.start_date);
    var legacyEnd = LMS.toStr(data.end_date);
    if (!LMS.isIsoDate(legacyStart) || !LMS.isIsoDate(legacyEnd)) {
      throw new Error('특강 시작일과 종료일을 입력해 주세요.');
    }
    if (legacyStart > legacyEnd) throw new Error('특강 종료일은 시작일 이후여야 합니다.');
    out.start_date = legacyStart;
    out.end_date = legacyEnd;
  }
  ['exam_period_id', 'target_school', 'target_grade'].forEach(function (key) {
    if (has(key) || !isUpdate) out[key] = LMS.toStr(data[key]);
  });
  if (has('curriculum')) {
    // Validate here; ids are assigned by the service, which knows the previous list.
    LMS.normalizeCurriculum(data.curriculum);
    out.curriculum = LMS.jsonList(data.curriculum);
  }
  return out;
};

/**
 * Validate a curriculum list. Units keep their unit_id across renames and reorders; new or
 * duplicated rows get a fresh id from makeId (the app-wide sequence, so a deleted unit's id is
 * never handed out again while old plans may still point at it).
 */
LMS.normalizeCurriculum = function (list, makeId) {
  var rows = LMS.jsonList(list);
  if (rows.length > 200) throw new Error('단원은 200개까지 입력할 수 있습니다.');
  var seen = {};
  var out = [];
  rows.forEach(function (u, i) {
    if (!u) return;
    var title = LMS.clipText(u.title, 200);
    if (!title) return;
    var sessions = Number(u.sessions === undefined || u.sessions === '' ? 1 : u.sessions);
    if (!isFinite(sessions) || Math.round(sessions) !== sessions || sessions < 1 || sessions > LMS.CURRICULUM_MAX_SESSIONS) {
      throw new Error((i + 1) + '번째 단원의 수업 횟수는 1~' + LMS.CURRICULUM_MAX_SESSIONS + ' 사이 정수여야 합니다.');
    }
    var id = LMS.clipText(u.unit_id, 40);
    if (!id || seen[id]) id = makeId ? makeId() : '';
    if (id) seen[id] = true;
    // completed: finished before plans existed (e.g. when the list is first entered mid-term).
    out.push({
      unit_id: id, book_id: u.book_id === undefined || u.book_id === null ? undefined : LMS.clipText(u.book_id, 40), textbook: LMS.clipText(u.textbook, 100), title: title, sessions: sessions,
      completed: u.completed === true || u.completed === 'true'
    });
  });
  return out;
};

LMS.clipText = function (value, max) {
  var s = LMS.toStr(value);
  return s.length > max ? s.slice(0, max) : s;
};

/** Most frequent non-empty value (first seen wins ties); '' when none. */
LMS.modeValue = function (values) {
  var counts = {};
  var order = [];
  (values || []).forEach(function (v) {
    var key = LMS.toStr(v);
    if (!key) return;
    if (!counts[key]) {
      counts[key] = 0;
      order.push(key);
    }
    counts[key] += 1;
  });
  var best = '';
  order.forEach(function (key) {
    if (!best || counts[key] > counts[best]) best = key;
  });
  return best;
};

LMS.CLASS_SESSION_FIELDS = [
  'progress', 'content', 'test_title', 'test_max_score', 'test_difficulty', 'test_scope', 'class_notice', 'memo'
];

/** Partial input: only the session fields present in data are returned. */
LMS.validateClassSessionInput = function (data) {
  data = data || {};
  if (!LMS.isIsoDate(data.lesson_date)) throw new Error('수업 날짜가 올바르지 않습니다.');
  if (LMS.isBlank(data.class_id)) throw new Error('반 정보를 찾을 수 없습니다.');
  var out = { lesson_date: LMS.toStr(data.lesson_date), class_id: LMS.toStr(data.class_id) };
  LMS.CLASS_SESSION_FIELDS.forEach(function (key) {
    if (!Object.prototype.hasOwnProperty.call(data, key) || data[key] === undefined) return;
    out[key] = LMS.toStr(data[key]);
  });
  // Not a text field: the books are checked against the class in LMS.resolveBookProgress.
  if (data.book_progress !== undefined) out.book_progress = LMS.bookProgressList(data.book_progress);
  if (out.test_max_score !== undefined && out.test_max_score !== '') {
    var max = LMS.toNum(out.test_max_score);
    if (max === null || max <= 0) throw new Error('테스트 만점은 0보다 큰 숫자여야 합니다.');
    out.test_max_score = max;
  }
  if (out.test_difficulty) LMS.assertEnum(out.test_difficulty, LMS.DIFFICULTY, '난이도', true);
  if (out.test_scope !== undefined) out.test_scope = LMS.clipText(out.test_scope, 500);
  return out;
};

/** Identity of a school exam: same year/semester/type/school+grade (and title for 기타). */
LMS.schoolExamKey = function (row) {
  return [row.school_year, row.semester, row.exam_type, row.school_key,
    LMS.toStr(row.exam_type) === '기타' ? LMS.toStr(row.title) : ''].join('|');
};

LMS.daysBetween = function (fromIso, toIso) {
  var a = LMS.toStr(fromIso).split('-').map(Number);
  var b = LMS.toStr(toIso).split('-').map(Number);
  if (a.length !== 3 || b.length !== 3) return null;
  return Math.round((Date.UTC(b[0], b[1] - 1, b[2]) - Date.UTC(a[0], a[1] - 1, a[2])) / 86400000);
};

LMS.validateCounselingNoteInput = function (data, isUpdate) {
  data = data || {};
  if (isUpdate && LMS.isBlank(data.note_id)) {
    throw new Error('상담일지를 찾을 수 없습니다.');
  }
  if (LMS.isBlank(data.student_id)) throw new Error('학생 정보를 찾을 수 없습니다.');
  var kind = LMS.assertEnum(data.kind, LMS.COUNSEL_KIND, '상담 종류');
  var date = LMS.toStr(data.counsel_date);
  if (!LMS.isIsoDate(date)) {
    throw new Error('상담일 형식이 올바르지 않습니다. YYYY-MM-DD로 입력해 주세요.');
  }
  var content = LMS.toStr(data.content);
  if (!content) throw new Error('상담 내용을 입력해 주세요.');
  var followDate = LMS.toStr(data.follow_up_date);
  if (followDate && !LMS.isIsoDate(followDate)) throw new Error('후속 조치 날짜 형식이 올바르지 않습니다.');
  return {
    note_id: LMS.toStr(data.note_id),
    student_id: LMS.toStr(data.student_id),
    kind: kind,
    counsel_date: date,
    title: LMS.toStr(data.title),
    content: content,
    follow_up_date: followDate,
    follow_up_title: followDate ? (LMS.toStr(data.follow_up_title) || (kind === '학부모' ? '학부모 후속 연락' : '학생 후속 상담')) : ''
  };
};

LMS.uniqueIds = function (values) {
  var seen = {};
  var out = [];
  (values || []).forEach(function (v) {
    var s = LMS.toStr(v);
    if (!s || seen[s]) return;
    seen[s] = true;
    out.push(s);
  });
  return out;
};

LMS.makeupStudentIds = function (data) {
  data = data || {};
  var ids = [];
  if (Array.isArray(data.student_ids)) ids = ids.concat(data.student_ids);
  if (!LMS.isBlank(data.student_id)) ids.push(data.student_id);
  return LMS.uniqueIds(ids);
};

LMS.validateTaskInput = function (data, isUpdate) {
  data = data || {};
  if (isUpdate && LMS.isBlank(data.task_id)) {
    throw new Error('할 일을 찾을 수 없습니다.');
  }
  var dueDate = LMS.toStr(data.due_date);
  if (!LMS.isIsoDate(dueDate)) {
    throw new Error('예정일 형식이 올바르지 않습니다. YYYY-MM-DD로 입력해 주세요.');
  }
  var kind = LMS.assertEnum(data.kind, LMS.TASK_KIND, '할 일 종류');
  var title = LMS.toStr(data.title);
  if (!title) throw new Error('할 일 제목을 입력해 주세요.');
  var status = LMS.toStr(data.status) || '예정';
  LMS.assertEnum(status, LMS.TASK_STATUS, '할 일 상태');
  return {
    task_id: LMS.toStr(data.task_id),
    due_date: dueDate,
    kind: kind,
    title: title,
    memo: LMS.toStr(data.memo),
    student_id: LMS.toStr(data.student_id),
    class_id: LMS.toStr(data.class_id),
    status: status,
    source: 'manual'
  };
};

/** Tasks stored without a source were made by hand. */
LMS.taskSource = function (task) {
  return LMS.toStr(task && task.source) || 'manual';
};

/** A counseling follow-up belongs to its note: it is changed or removed there, never as a task. */
LMS.isTaskEditable = function (task) {
  return LMS.taskSource(task) !== 'counseling';
};

LMS.assertTaskEditable = function (task, message) {
  if (!LMS.isTaskEditable(task)) throw new Error(message || '상담일지에서 수정해 주세요.');
  return task;
};

/** Still open (예정) with a due date before `date`. */
LMS.isTaskOverdue = function (task, date) {
  return LMS.toStr(task && task.status) === '예정' && LMS.toStr(task.due_date) < LMS.toStr(date);
};

/** One stored task as the day agenda and today board list it, with what the screen may do to it on `date`. */
LMS.taskItem = function (row, students, classes, date) {
  var student = row.student_id ? LMS.findById(students || [], 'student_id', row.student_id) : null;
  var cls = row.class_id ? LMS.findById(classes || [], 'class_id', row.class_id) : null;
  return {
    id: row.task_id,
    task_id: row.task_id,
    source: LMS.taskSource(row),
    kind: row.kind,
    title: row.title,
    status: row.status,
    due_date: row.due_date,
    student_id: row.student_id || '',
    student_name: student ? student.name : '',
    class_id: row.class_id || '',
    class_name: cls ? cls.class_name : '',
    memo: row.memo || '',
    action: 'edit_task',
    editable: LMS.isTaskEditable(row),
    overdue: LMS.isTaskOverdue(row, date)
  };
};

LMS.validateClassPlanInput = function (data, isUpdate) {
  data = data || {};
  if (isUpdate && LMS.isBlank(data.plan_id)) {
    throw new Error('강의 계획을 찾을 수 없습니다.');
  }
  if (LMS.isBlank(data.class_id)) throw new Error('반을 선택해 주세요.');
  var periodType = LMS.assertEnum(data.period_type, LMS.PLAN_PERIOD, '계획 기간');
  var anchor = LMS.toStr(data.period_key) || LMS.toStr(data.date) || LMS.toStr(data.anchor_date);
  var periodKey = LMS.normalizePlanPeriodKey(periodType, anchor);
  var title = LMS.toStr(data.title);
  var objectives = LMS.toStr(data.objectives);
  var content = LMS.toStr(data.content);
  var materials = LMS.toStr(data.materials);
  var homework = LMS.toStr(data.homework);
  var memo = LMS.toStr(data.memo);
  var unitIds = LMS.uniqueIds(LMS.jsonList(data.unit_ids));
  if (!title && !objectives && !content && !materials && !homework && !memo && !unitIds.length) {
    throw new Error('계획 내용을 한 곳 이상 입력해 주세요.');
  }
  var doneStatus = periodType === '일간' ? LMS.assertEnum(data.done_status, LMS.PLAN_DONE_STATUS, '진행 결과', true) : '';
  return {
    unit_ids: unitIds,
    done_status: doneStatus,
    plan_id: LMS.toStr(data.plan_id),
    class_id: LMS.toStr(data.class_id),
    period_type: periodType,
    period_key: periodKey,
    title: title,
    objectives: objectives,
    content: content,
    materials: materials,
    homework: homework,
    memo: memo
  };
};

LMS.validateMakeupSessionInput = function (data, isUpdate) {
  data = data || {};
  if (isUpdate && LMS.isBlank(data.makeup_id)) {
    throw new Error('보강 일정을 찾을 수 없습니다.');
  }
  if (!LMS.isIsoDate(data.makeup_date)) {
    throw new Error('보강일 형식이 올바르지 않습니다. YYYY-MM-DD로 입력해 주세요.');
  }
  var kind = LMS.assertEnum(data.kind, LMS.MAKEUP_KIND, '보강 종류');
  if (kind === '반' && LMS.isBlank(data.class_id)) {
    throw new Error('반을 선택해 주세요.');
  }
  var studentIds = kind === '학생' ? LMS.makeupStudentIds(data) : [];
  if (kind === '학생' && !studentIds.length) {
    throw new Error('학생을 선택해 주세요.');
  }
  if (isUpdate && studentIds.length > 1) {
    throw new Error('수정할 때는 학생을 한 명만 선택해 주세요.');
  }
  var start = LMS.normalizeTime(LMS.toStr(data.start_time).slice(0, 5));
  var end = LMS.normalizeTime(LMS.toStr(data.end_time).slice(0, 5));
  if (start === null) throw new Error('시작 시간 형식이 올바르지 않습니다.');
  if (end === null) throw new Error('종료 시간 형식이 올바르지 않습니다.');
  if (start && end && end <= start) throw new Error('종료 시간이 시작 시간보다 늦어야 합니다.');
  var status = LMS.toStr(data.status) || '예정';
  LMS.assertEnum(status, LMS.MAKEUP_STATUS, '보강 상태');
  return {
    makeup_id: LMS.toStr(data.makeup_id),
    makeup_date: LMS.toStr(data.makeup_date),
    start_time: start,
    end_time: end,
    kind: kind,
    class_id: LMS.toStr(data.class_id),
    student_id: studentIds[0] || '',
    student_ids: studentIds,
    title: LMS.toStr(data.title),
    memo: LMS.toStr(data.memo),
    status: status
  };
};

LMS.validateLessonInput = function (data) {
  data = data || {};
  if (!LMS.isIsoDate(data.lesson_date)) {
    throw new Error('수업일 형식이 올바르지 않습니다. YYYY-MM-DD로 입력해 주세요.');
  }
  if (LMS.isBlank(data.student_id)) throw new Error('학생 정보를 찾을 수 없습니다.');
  if (LMS.isBlank(data.class_id)) throw new Error('반 정보를 찾을 수 없습니다.');

  var attendance = LMS.toStr(data.attendance) || '출석';
  LMS.assertEnum(attendance, LMS.ATTENDANCE, '출석');

  var testStatus = LMS.toStr(data.test_status) || '미실시';
  LMS.assertEnum(testStatus, LMS.TEST_STATUS, '테스트 상태');

  var score = data.test_score;
  var max = data.test_max_score;
  if (testStatus === '실시') {
    var s = LMS.toNum(score);
    var m = LMS.toNum(max);
    if (s === null) throw new Error('테스트 점수는 숫자여야 합니다.');
    if (s < 0) throw new Error('테스트 점수는 0 이상이어야 합니다.');
    if (m === null) throw new Error('테스트 만점은 숫자여야 합니다.');
    if (m <= 0) throw new Error('테스트 만점은 0보다 커야 합니다.');
    if (s > m) throw new Error('테스트 점수가 만점보다 클 수 없습니다.');
    score = s;
    max = m;
  } else {
    score = LMS.isBlank(score) ? '' : LMS.toNum(score);
    max = LMS.isBlank(max) ? '' : LMS.toNum(max);
    if (max !== '' && max !== null && max <= 0) {
      throw new Error('테스트 만점은 0보다 커야 합니다.');
    }
    if (score === null) score = '';
    if (max === null) max = '';
  }

  var difficulty = LMS.toStr(data.test_difficulty);
  if (difficulty) LMS.assertEnum(difficulty, LMS.DIFFICULTY, '난이도', true);

  // A 결석 day has no grade of its own: it carries the 결석 mark whatever was sent.
  var assignment = attendance === '결석' ? LMS.ABSENT_MARK : LMS.assignmentCode(data.assignment_completion);
  var concentration = LMS.toStr(data.concentration);
  if (concentration === '결석') concentration = 'ABSENT';
  if (concentration) LMS.assertEnum(concentration, LMS.CONCENTRATION, '수업 집중도', true);

  var progress = LMS.toStr(data.progress);
  // A student's own progress needs text; an empty one follows the class progress again.
  var progressOwn = LMS.toStr(data.progress_own).toUpperCase() === 'Y' && progress ? 'Y' : '';
  // Only a tested row can carry its own paper; title / max / difficulty then belong to the student.
  var testOwn = LMS.toStr(data.test_own).toUpperCase() === 'Y' && testStatus === '실시' ? 'Y' : '';

  var out = {
    lesson_id: LMS.toStr(data.lesson_id),
    lesson_date: LMS.toStr(data.lesson_date),
    student_id: LMS.toStr(data.student_id),
    class_id: LMS.toStr(data.class_id),
    attendance: attendance,
    test_status: testStatus,
    test_score: score,
    test_max_score: max,
    test_difficulty: difficulty,
    test_own: testOwn,
    test_title: testOwn ? LMS.toStr(data.test_title) : '',
    assignment_completion: assignment,
    concentration: concentration,
    progress: progress,
    progress_own: progressOwn,
    homework: LMS.toStr(data.homework),
    special_note: LMS.toStr(data.special_note),
    student_notice: LMS.toStr(data.student_notice),
    homework_replace_class: LMS.normalizeHomeworkReplaceClass(data.homework_replace_class)
  };
  // The own books' progress is settled by the lessons module (LMS.resolveOwnBookProgress).
  if (data.own_book_progress !== undefined) out.own_book_progress = LMS.bookProgressList(data.own_book_progress);
  return out;
};

/**
 * The paper a student lesson was tested on: the student's own (test_own 'Y') or the class session's.
 * key groups students who sat the same paper; every class-paper row shares 'class'.
 */
LMS.lessonTestPaper = function (lesson, session) {
  lesson = lesson || {};
  session = session || {};
  if (LMS.toStr(lesson.test_own) === 'Y') {
    var title = LMS.toStr(lesson.test_title);
    var max = LMS.toNum(lesson.test_max_score);
    var difficulty = LMS.toStr(lesson.test_difficulty);
    return {
      own: true,
      title: title,
      max: max,
      difficulty: difficulty,
      key: ['own', title, max === null ? '' : max, difficulty].join('|')
    };
  }
  var classMax = LMS.toNum(lesson.test_max_score);
  return {
    own: false,
    title: LMS.toStr(session.test_title),
    max: classMax === null ? LMS.toNum(session.test_max_score) : classMax,
    difficulty: LMS.toStr(lesson.test_difficulty) || LMS.toStr(session.test_difficulty),
    key: 'class'
  };
};

LMS.settingsFromRows = function (rows) {
  var out = {};
  Object.keys(LMS.DEFAULT_SETTINGS).forEach(function (k) {
    out[k] = LMS.DEFAULT_SETTINGS[k];
  });
  (rows || []).forEach(function (row) {
    var key = LMS.toStr(row.key);
    if (!key) return;
    out[key] = row.value === undefined || row.value === null ? '' : String(row.value);
  });
  return out;
};

LMS.settingsToRows = function (map) {
  return Object.keys(map).map(function (key) {
    return { key: key, value: map[key] };
  });
};

LMS.findById = function (rows, field, id) {
  var target = LMS.toStr(id);
  for (var i = 0; i < (rows || []).length; i++) {
    if (LMS.toStr(rows[i][field]) === target) return rows[i];
  }
  return null;
};

LMS.TABLE_PK = {
  Students: 'student_id',
  Classes: 'class_id',
  StudentClasses: 'id',
  Lessons: 'lesson_id',
  ClassSessionNotices: 'id',
  ClassSessions: 'session_id',
  ExamPeriods: 'exam_period_id',
  SchoolExams: 'school_exam_id',
  MonthlyReports: 'monthly_report_id',
  CounselingNotes: 'note_id',
  MakeupSessions: 'makeup_id',
  Tasks: 'task_id',
  ClassPlans: 'plan_id',
  PlanDrafts: 'draft_id',
  HomeworkItems: 'item_id',
  HomeworkChecks: 'check_id',
  Settings: 'key',
  _Meta: 'prefix'
};

LMS.rowValues = function (row, headers) {
  return (headers || []).map(function (h) {
    var v = row ? row[h] : '';
    return v === undefined || v === null ? '' : v;
  });
};

LMS.compactHeaderRow = function (row) {
  var out = [];
  for (var i = 0; i < (row || []).length; i++) {
    var v = LMS.toStr(row[i]);
    if (!v) break;
    out.push(v);
  }
  return out;
};

LMS.headersMatch = function (current, expected) {
  current = current || [];
  expected = expected || [];
  if (current.length !== expected.length) return false;
  for (var i = 0; i < expected.length; i++) {
    if (LMS.toStr(current[i]) !== LMS.toStr(expected[i])) return false;
  }
  return true;
};

/**
 * Compare previous sheet rows to the next in-memory table.
 * Sheet row numbers are 1-based with row 1 = headers, so data starts at 2.
 */
LMS.diffTableRows = function (prev, next, pk, headers) {
  prev = prev || [];
  next = next || [];
  if (!pk) return { needsFullRewrite: true, updates: [], appends: [] };

  var prevIndex = {};
  for (var i = 0; i < prev.length; i++) {
    var id = LMS.toStr(prev[i][pk]);
    if (!id || prevIndex[id] !== undefined) {
      return { needsFullRewrite: true, updates: [], appends: [] };
    }
    prevIndex[id] = i;
  }

  var seen = {};
  var updates = [];
  var appends = [];
  for (var j = 0; j < next.length; j++) {
    var nid = LMS.toStr(next[j][pk]);
    if (!nid || seen[nid]) {
      return { needsFullRewrite: true, updates: [], appends: [] };
    }
    seen[nid] = true;
    var values = LMS.rowValues(next[j], headers);
    var idx = prevIndex[nid];
    if (idx === undefined) {
      appends.push(values);
    } else if (JSON.stringify(LMS.rowValues(prev[idx], headers)) !== JSON.stringify(values)) {
      updates.push({ row: idx + 2, values: values });
    }
  }

  for (var pid in prevIndex) {
    if (!Object.prototype.hasOwnProperty.call(prevIndex, pid)) continue;
    if (!seen[pid]) return { needsFullRewrite: true, updates: [], appends: [] };
  }

  return { needsFullRewrite: false, updates: updates, appends: appends };
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = LMS;
}
