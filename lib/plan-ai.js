import { isAiConfigured, requestJson } from './ai-client.js';
import { createAliasBook, realNameAiOn } from './ai-alias.js';
import { LMS } from './lms.js';

const SYSTEM_PROMPT = `당신은 학원 수학 강사의 수업 계획을 돕는 보조자입니다.
주어진 JSON만 근거로 이번 달 반 강의 계획 초안을 만듭니다. 최종 결정은 강사가 합니다.

규칙:
- days에는 plannable_dates에 있는 날짜만, 날짜마다 한 번씩 씁니다. 다른 날짜를 만들지 않습니다.
- unit_ids에는 curriculum에 있는 unit_id만 씁니다. 단원 순서를 지키고, done이 sessions보다 작은 단원부터 이어 갑니다.
- basic_split은 단원 수업 횟수만으로 나눈 기본안입니다. 진도가 밀렸거나(recent_sessions의 done_status), 숙제 완료율(homework_rate, A인 숙제 비율)·숙제 평균 점수(homework_average, A 100, B 75, C 50 평균)·출석률이 낮거나, 학교 시험(upcoming_school_exams)이 가까우면 속도를 조절하고 복습·시험 대비 수업을 넣습니다.
- 학생은 ref(S1, S2…)로만 나옵니다. 학생별 요약은 반 계획의 속도와 복습을 정하는 근거로만 쓰고, 학생 개인에게 줄 과제나 조치는 쓰지 않습니다.
- 근거 없는 사실을 만들지 않습니다. 한국어로 짧고 구체적으로 씁니다.
- 아래 형식의 JSON 객체 하나만 출력합니다. 설명이나 코드블록은 쓰지 않습니다.

{
  "rationale": "이렇게 짠 이유 2~4문장",
  "month": { "title": "이달 목표 한 줄", "objectives": "- 목표1\\n- 목표2" },
  "days": [ { "date": "YYYY-MM-DD", "unit_ids": ["..."], "title": "수업 제목", "content": "수업 흐름", "homework": "숙제", "materials": "" } ]
}`;

const ALIAS_PROMPT = `

별칭 규칙(개인정보 보호):
- 학생 이름은 S1 같은 별칭으로, 학교 이름은 SCH1 같은 별칭으로 나옵니다. 반 이름이나 수업 기록 글 안에서도 같습니다. 실제 이름을 짐작하지 않습니다.
- 학교는 별칭(SCH1)을 그대로 씁니다. 앱이 실제 학교 이름으로 바꿉니다. 학생 별칭은 바꾸지 않으므로 계획 글에 쓰지 않습니다.`;

// Ids and dates the model must give back unchanged: never rewritten on the way out or back.
const NOT_TEXT = new Set(['unit_id', 'unit_ids', 'date', 'ref']);

function mapText(value, fn, key = '') {
  if (NOT_TEXT.has(key)) return value;
  if (typeof value === 'string') return fn(value);
  if (Array.isArray(value)) return value.map((v) => mapText(v, fn, key));
  if (value && typeof value === 'object') {
    const out = {};
    Object.keys(value).forEach((k) => { out[k] = mapText(value[k], fn, k); });
    return out;
  }
  return value;
}

/**
 * The plan input as the AI may see it when real names are off: each student row carries the
 * student's workspace alias (the one the alias book turns back into a name), and every student or
 * school name inside a text (class name, school of an exam, what a teacher typed as progress) is
 * replaced by its alias, and a phone number typed into one is left out. rosterIds: the student ids of input.students, in order.
 */
export function aliasPlanInput(input, rosterIds, book) {
  const ids = Array.isArray(rosterIds) ? rosterIds : [];
  const students = (input.students || []).map((s, i) => ({ ...s, ref: book.refOf(ids[i]) || s.ref }));
  return mapText({ ...input, students }, (text) => LMS.maskPhones(book.alias(text)));
}

/**
 * The model's plan with school aliases turned back into school names, for the teacher to read.
 * Student aliases are left as they are: in a maths plan S1, S2 or S10 is as likely a sum as a
 * student, and a plan is for the class (the prompt asks for nothing about one student).
 */
export function dealiasPlanResult(result, book) {
  return mapText(result, book.dealiasSchools);
}

export function buildPlanAiMessages(input, retry, aliased = false) {
  const messages = [
    { role: 'system', content: aliased ? SYSTEM_PROMPT + ALIAS_PROMPT : SYSTEM_PROMPT },
    { role: 'user', content: '이번 달 반 데이터입니다. 규칙에 맞는 JSON만 출력하세요.\n\n' + JSON.stringify(input) }
  ];
  if (retry) {
    messages.push({ role: 'user', content: '앞 응답을 JSON으로 읽을 수 없었습니다. 설명 없이 형식에 맞는 JSON 객체 하나만 다시 출력하세요.' });
  }
  return messages;
}

/** Ask the model for a plan JSON. Returns { result, model }; see requestJson for retries. */
export function requestPlanAi(input, options = {}) {
  return requestJson((retry) => buildPlanAiMessages(input, retry, !!options.aliased), options);
}

/**
 * The plan screen's one "초안 만들기" step. With an AI key: read context → ask AI → save the draft,
 * each DB step in its own short transaction (`run`) so the AI wait never holds the DB lock.
 * Without a key, or when the AI call fails, the unit-order split is drafted instead and says why.
 * Errors about the class itself (no unit list, no days left) are thrown as-is.
 * Unless the workspace turned on 실명 AI 전송, names and schools go out as aliases (lib/ai-alias.js);
 * school aliases come back as school names in the saved draft.
 * options.onSend(): called once when a request to the AI is actually made (the route records it).
 */
export async function draftClassPlan(classId, month, run, options = {}) {
  const configured = options.configured ?? isAiConfigured();
  const split = (note) => run((api) => api.createSplitDraft(classId, month, note));
  if (!configured) return split('AI 키가 없어 단원 순서대로 나눴습니다.');
  const { ctx, book } = await run((api) => ({
    ctx: api.getClassPlanContext(classId, month),
    book: realNameAiOn(api.getSettings()) ? null : createAliasBook(api.getStudents())
  }), { read: true });
  const input = book ? aliasPlanInput(ctx.input, ctx.roster_ids, book) : ctx.input;
  // The class's data leaves the server at the first request, whether or not a usable plan comes back.
  const send = options.fetch || fetch;
  let told = false;
  const fetchOnce = (...args) => {
    if (!told && typeof options.onSend === 'function') options.onSend();
    told = true;
    return send(...args);
  };
  let ai;
  try {
    ai = await requestPlanAi(input, { ...options, aliased: !!book, fetch: fetchOnce });
  } catch (e) {
    return split('AI를 쓰지 못해 단원 순서대로 나눴습니다. (' + (e && e.message ? e.message : String(e)) + ')');
  }
  const result = book ? dealiasPlanResult(ai.result, book) : ai.result;
  return run((api) => api.saveAiPlanDraft(classId, month, result, { base_version: ctx.base_version, model: ai.model }));
}
