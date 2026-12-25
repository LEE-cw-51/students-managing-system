import { LMS } from './lms.js';

/**
 * Names and schools never leave the server in an AI payload unless the workspace turned on
 * `실명 AI 전송` (Settings real_name_ai, default off). Instead the payload carries aliases:
 * students S1, S2… (LMS.studentAlias) and schools SCH1, SCH2… The assistant, the Claude connector,
 * the monthly report AI and the class plan AI (lib/plan-ai.js) all use this one book.
 * The alias book is rebuilt from the student list for every request, in student_id order, so
 * it is stable and needs no storage; dealias() turns the model's answer back into real names
 * for the app. Counseling text and phone numbers do not go out either: tool results lose them in
 * outboundToolResult, change lines and connector turns in the history in LMS.agentChangeForAi.
 */

export const COUNSELING_OMITTED = LMS.COUNSELING_OMITTED;

const MIN_NAME_CHARS = 2;
// An alias, or the start of one at the end of streamed text (S, SC, SCH, S1, SCH12…).
const ALIAS_AT = /(?<![A-Za-z0-9])(SCH|S)(\d+)(?![0-9])/g;
const PARTIAL_ALIAS_AT_END = /(?<![A-Za-z0-9])S(?:C|CH)?\d*$/;

// A given name without its surname ("지수" for "김지수") is only taken for the student when it stands as a
// word of its own: no Hangul before it, and after it nothing, a non-Hangul character, or what follows a
// name (이, a particle, a title). So "지수함수" and "유리수" stay as they are.
const AFTER_GIVEN_NAME = '(?=이?(?:(?:에게서?|한테서?|께서?|이랑|랑|하고|부터|까지|처럼|보다|에|의|을|를|은|는|이|가|와|과|도|만|야|아|네|씨|님|군|양)(?:는|도|만|의)?)?(?![가-힣]))';
// Given names that are also words of school maths. Standing alone with a particle ("지수는 3이다") they
// cannot be told from the term, so they are left as they are; the full name is still replaced.
const MATH_WORDS = new Set([
  '지수', '유리', '정수', '상수', '인수', '진수', '대수', '기하', '자연', '소수', '분수', '변수', '함수', '실수', '허수',
  '무리', '양수', '음수', '배수', '약수', '계수', '차수', '도수', '가수', '수열', '원소', '집합', '명제', '비례', '평균',
  '분산', '확률', '통계', '미분', '적분', '극한', '연속', '대칭', '합동', '도형', '항등', '이항', '조합', '순열', '미지'
]);

// A school written short ("한빛중" for "한빛중학교") is taken for the school when it stands as a word: no
// Hangul before it, and after it nothing, a non-Hangul character, or a particle. So "한빛중앙교회" stays.
const AFTER_SCHOOL = '(?=(?:에서|에게|으로|로|까지|부터|보다|처럼|에|의|을|를|은|는|이|가|와|과|도|만)?(?:는|도|만|의)?(?![가-힣]))';

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** One school however it is spelled: spaces and a trailing 학교 do not count (as LMS.schoolGroupKey). */
const schoolKey = (s) => s.replace(/\s+/g, '').replace(/학교$/, '');
const text = (v) => (v === null || v === undefined ? '' : String(v).trim());

/** Turns a Settings map (or the real_name_ai value itself) into "may real names go to the AI". */
export function realNameAiOn(settingsOrValue) {
  return LMS.realNameAiOn(settingsOrValue);
}

/**
 * students: rows with student_id, name, school. Returns the alias book:
 *   alias(value)   text → text with names and schools replaced
 *   dealias(value) text → text with aliases replaced by the real names
 *   dealiasSchools(value) the same for school aliases only
 *   aliasDeep(v) / dealiasDeep(v)  the same for every string inside objects and arrays
 *   refOf(studentId) the student's alias ('' when unknown)
 */
export function createAliasBook(students) {
  const rows = (students || [])
    .map((s) => ({ student_id: text(s.student_id), name: text(s.name), school: text(s.school) }))
    .sort((a, b) => a.student_id.localeCompare(b.student_id));
  const byId = new Map();
  const nameToAlias = new Map();
  const aliasToName = new Map();
  const schoolToAlias = new Map();
  const aliasToSchool = new Map();
  const aliasOfSchoolKey = new Map();

  rows.forEach((s, i) => {
    const ref = LMS.studentAlias(i);
    if (s.student_id) byId.set(s.student_id, ref);
    aliasToName.set(ref, s.name);
    const addName = (n) => { if (n.length >= MIN_NAME_CHARS && !nameToAlias.has(n)) nameToAlias.set(n, ref); };
    addName(s.name);
    if (s.school && !schoolToAlias.has(s.school) && s.school.length >= MIN_NAME_CHARS) {
      // "한빛중" and "한빛중학교" are one school with one alias. It reads back as the shortest spelling the
      // students have, so a search the AI makes with it still finds the students of every spelling.
      const key = schoolKey(s.school);
      let ref2 = aliasOfSchoolKey.get(key);
      if (!ref2) {
        ref2 = 'SCH' + (aliasToSchool.size + 1);
        aliasOfSchoolKey.set(key, ref2);
        aliasToSchool.set(ref2, s.school);
      } else if (s.school.length < aliasToSchool.get(ref2).length) {
        aliasToSchool.set(ref2, s.school);
      }
      schoolToAlias.set(s.school, ref2);
    }
  });
  // The other ways each school gets written: short ("한빛중"), with 학교, and with spaces inside
  // ("한빛 중학교"), keyed without spaces. Text does not always copy the student's school field.
  const schoolFormToAlias = new Map();
  const addForm = (form, ref2) => {
    if (form.length >= MIN_NAME_CHARS && !schoolFormToAlias.has(form) && !nameToAlias.has(form)) schoolFormToAlias.set(form, ref2);
  };
  aliasOfSchoolKey.forEach((ref2, key) => { addForm(key, ref2); addForm(key + '학교', ref2); });
  schoolToAlias.forEach((ref2, exact) => addForm(exact.replace(/\s+/g, ''), ref2));
  // Given names ("민수" for "김민수") are what teachers type; alias them when only one student has it.
  const given = new Map();
  rows.forEach((s, i) => {
    if (s.name.length === 3) given.set(s.name.slice(1), (given.get(s.name.slice(1)) || []).concat(LMS.studentAlias(i)));
  });
  const givenToAlias = new Map();
  given.forEach((refs, n) => {
    if (refs.length === 1 && !nameToAlias.has(n) && !MATH_WORDS.has(n)) givenToAlias.set(n, refs[0]);
  });

  // Longest first, so a full name wins over the given name inside it, and "한빛중학교" over "한빛중".
  // Names and schools exactly as the student rows have them match anywhere, as they always did. The
  // other spellings of a school match with spaces allowed inside, and only as a word of their own.
  const spaced = (t) => Array.from(t).map(escapeRe).join('\\s*');
  const terms = Array.from(nameToAlias.keys()).concat(Array.from(schoolToAlias.keys()))
    .map((t) => ({ length: t.length, exact: 0, pattern: escapeRe(t) }))
    .concat(Array.from(schoolFormToAlias.keys()).map((t) => ({ length: t.length, exact: 1, pattern: '(?<![가-힣])' + spaced(t) + AFTER_SCHOOL })))
    .sort((x, y) => y.length - x.length || x.exact - y.exact || x.pattern.localeCompare(y.pattern));
  const givenNames = Array.from(givenToAlias.keys()).sort((x, y) => y.length - x.length || x.localeCompare(y)).map(escapeRe);
  const parts = terms.map((t) => t.pattern);
  if (givenNames.length) parts.push('(?<![가-힣])(?:' + givenNames.join('|') + ')' + AFTER_GIVEN_NAME);
  const termRe = parts.length ? new RegExp(parts.join('|'), 'g') : null;
  const aliasOfTerm = (t) => nameToAlias.get(t) || schoolToAlias.get(t) || givenToAlias.get(t) || schoolFormToAlias.get(t.replace(/\s+/g, '')) || t;

  const alias = (value) => {
    const s = value === null || value === undefined ? '' : String(value);
    return termRe ? s.replace(termRe, aliasOfTerm) : s;
  };
  const dealias = (value) => {
    const s = value === null || value === undefined ? '' : String(value);
    return s.replace(ALIAS_AT, (m, kind, n) => {
      const key = kind + n;
      const real = kind === 'S' ? aliasToName.get(key) : aliasToSchool.get(key);
      return real || m;
    });
  };
  // Only SCH1, SCH2…: for text where S1 or S10 may be the text's own (a sum in a maths plan).
  const dealiasSchools = (value) => {
    const s = value === null || value === undefined ? '' : String(value);
    return s.replace(ALIAS_AT, (m, kind, n) => (kind === 'SCH' && aliasToSchool.get(kind + n)) || m);
  };
  const walk = (fn, v) => {
    if (typeof v === 'string') return fn(v);
    if (Array.isArray(v)) return v.map((x) => walk(fn, x));
    if (v && typeof v === 'object') {
      const out = {};
      Object.keys(v).forEach((k) => { out[k] = walk(fn, v[k]); });
      return out;
    }
    return v;
  };
  const aliasDeep = (v) => {
    // An object that names its student keeps that student's own alias, even for a shared name.
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const ref = typeof v.student_id === 'string' ? byId.get(v.student_id) : '';
      const out = {};
      Object.keys(v).forEach((k) => {
        out[k] = ref && (k === 'name' || k === 'student_name') && typeof v[k] === 'string' ? ref : aliasDeep(v[k]);
      });
      return out;
    }
    if (Array.isArray(v)) return v.map(aliasDeep);
    return typeof v === 'string' ? alias(v) : v;
  };

  return {
    alias,
    dealias,
    dealiasSchools,
    aliasDeep,
    dealiasDeep: (v) => walk(dealias, v),
    refOf: (studentId) => byId.get(text(studentId)) || ''
  };
}

/**
 * Dealiases streamed text. An alias can arrive split over two deltas, so a possible beginning of
 * one at the end is held back until the next push (or flush) shows what it was.
 */
export function createStreamDealiaser(book) {
  let held = '';
  return {
    push(delta) {
      const all = held + String(delta || '');
      const m = PARTIAL_ALIAS_AT_END.exec(all);
      const cut = m ? m.index : all.length;
      held = all.slice(cut);
      return book.dealias(all.slice(0, cut));
    },
    flush() {
      const rest = held;
      held = '';
      return book.dealias(rest);
    }
  };
}

const omitCounseling = (n) => ({
  ...n,
  ...('title' in n ? { title: COUNSELING_OMITTED } : {}),
  ...('content' in n ? { content: COUNSELING_OMITTED } : {}),
  ...('follow_up_title' in n ? { follow_up_title: n.follow_up_title ? COUNSELING_OMITTED : '' } : {})
});

// A follow-up task of a counseling note: its title is the note's follow-up, its memo quotes the note's title.
const omitFollowUp = (t) => ({
  ...t,
  ...('title' in t ? { title: COUNSELING_OMITTED } : {}),
  ...('memo' in t ? { memo: t.memo ? COUNSELING_OMITTED : '' } : {})
});

/**
 * Counseling text taken out of a value, wherever it sits and whichever tool returned it. The rows
 * are known by what they are: a counseling note has counsel_date, a follow-up task of a note has
 * source 'counseling' (LMS.taskSource). A tool that returns tasks must keep their source.
 */
function withoutCounseling(v) {
  if (Array.isArray(v)) return v.map(withoutCounseling);
  if (!v || typeof v !== 'object') return v;
  let row = v;
  if ('counsel_date' in row) row = omitCounseling(row);
  if (row.source === 'counseling') row = omitFollowUp(row);
  const out = {};
  Object.keys(row).forEach((k) => { out[k] = withoutCounseling(row[k]); });
  return out;
}

const deepStrings = (v, fn) => {
  if (typeof v === 'string') return fn(v);
  if (Array.isArray(v)) return v.map((x) => deepStrings(x, fn));
  if (v && typeof v === 'object') {
    const out = {};
    Object.keys(v).forEach((k) => { out[k] = deepStrings(v[k], fn); });
    return out;
  }
  return v;
};

/**
 * What the model may see of one read/write tool result when real names are off: no counseling
 * text, every student and school name replaced by its alias, and no phone number. The change line
 * of a write is made for the model before it gets here (lib/ai-propose.js changeLine).
 */
export function outboundToolResult(result, book) {
  return deepStrings(book.aliasDeep(withoutCounseling(result)), LMS.maskPhones);
}

/** The monthly report payload without real names, schools, memo, counseling text or phone numbers (payload.student.ref is the alias). */
export function aliasMonthlyPayload(payload, book) {
  const s = payload.student || {};
  return deepStrings(book.aliasDeep({
    ...payload,
    student: { ref: s.ref, grade: s.grade, status: s.status },
    student_memo: '',
    counseling_notes: (payload.counseling_notes || []).map((n) => ({
      counsel_date: n.counsel_date,
      kind: n.kind,
      content: COUNSELING_OMITTED
    }))
  }), LMS.maskPhones);
}
