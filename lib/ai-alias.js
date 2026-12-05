import { LMS } from './lms.js';

/**
 * Names and schools never leave the server in an AI payload unless the workspace turned on
 * `실명 AI 전송` (Settings real_name_ai, default off). Instead the payload carries aliases:
 * students S1, S2… (LMS.studentAlias, the same as the class plan AI) and schools SCH1, SCH2…
 * The alias book is rebuilt from the student list for every request, in student_id order, so
 * it is stable and needs no storage; dealias() turns the model's answer back into real names
 * for the app. Counseling text is not sent at all.
 */

export const COUNSELING_OMITTED = '(상담 원문은 외부 AI에 보내지 않습니다)';

const MIN_NAME_CHARS = 2;
// An alias, or the start of one at the end of streamed text (S, SC, SCH, S1, SCH12…).
const ALIAS_AT = /(?<![A-Za-z0-9])(SCH|S)(\d+)(?![0-9])/g;
const PARTIAL_ALIAS_AT_END = /(?<![A-Za-z0-9])S(?:C|CH)?\d*$/;

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const text = (v) => (v === null || v === undefined ? '' : String(v).trim());

/** Turns a Settings map (or the real_name_ai value itself) into "may real names go to the AI". */
export function realNameAiOn(settingsOrValue) {
  return LMS.realNameAiOn(settingsOrValue);
}

/**
 * students: rows with student_id, name, school. Returns the alias book:
 *   alias(value)   text → text with names and schools replaced
 *   dealias(value) text → text with aliases replaced by the real names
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

  rows.forEach((s, i) => {
    const ref = LMS.studentAlias(i);
    if (s.student_id) byId.set(s.student_id, ref);
    aliasToName.set(ref, s.name);
    const addName = (n) => { if (n.length >= MIN_NAME_CHARS && !nameToAlias.has(n)) nameToAlias.set(n, ref); };
    addName(s.name);
    if (s.school && !schoolToAlias.has(s.school) && s.school.length >= MIN_NAME_CHARS) {
      const ref2 = 'SCH' + (schoolToAlias.size + 1);
      schoolToAlias.set(s.school, ref2);
      aliasToSchool.set(ref2, s.school);
    }
  });
  // Given names ("민수" for "김민수") are what teachers type; alias them when only one student has it.
  const given = new Map();
  rows.forEach((s, i) => {
    if (s.name.length === 3) given.set(s.name.slice(1), (given.get(s.name.slice(1)) || []).concat(LMS.studentAlias(i)));
  });
  given.forEach((refs, n) => {
    if (refs.length === 1 && !nameToAlias.has(n)) nameToAlias.set(n, refs[0]);
  });

  const terms = Array.from(nameToAlias.keys()).concat(Array.from(schoolToAlias.keys()))
    .sort((a, b) => b.length - a.length || a.localeCompare(b));
  const termRe = terms.length ? new RegExp(terms.map(escapeRe).join('|'), 'g') : null;
  const aliasOfTerm = (t) => nameToAlias.get(t) || schoolToAlias.get(t) || t;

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

/**
 * What the model may see of one read/write tool result when real names are off: counseling
 * notes without their text, then every student and school name replaced by its alias.
 */
export function outboundToolResult(toolName, result, book) {
  let out = result;
  if (toolName === 'get_counseling_notes' && Array.isArray(out)) {
    out = out.map(omitCounseling);
  } else if (toolName === 'get_student_profile' && out && Array.isArray(out.recent_counseling)) {
    out = { ...out, recent_counseling: out.recent_counseling.map(omitCounseling) };
  }
  return book.aliasDeep(out);
}

/** The monthly report payload without real names, schools, memo or counseling text (payload.student.ref is the alias). */
export function aliasMonthlyPayload(payload, book) {
  const s = payload.student || {};
  return book.aliasDeep({
    ...payload,
    student: { ref: s.ref, grade: s.grade, status: s.status },
    student_memo: '',
    counseling_notes: (payload.counseling_notes || []).map((n) => ({
      counsel_date: n.counsel_date,
      kind: n.kind,
      content: COUNSELING_OMITTED
    }))
  });
}
