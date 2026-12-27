import { abortedError, getAgentAiConfig, getAgentProvider } from './ai-client.js';
import { getAgentTool, toolResultText } from './agent-tools.js';
import { createAliasBook, createStreamDealiaser, outboundToolResult, realNameAiOn } from './ai-alias.js';
import { createAnthropicProvider } from './agent-anthropic.js';
import { createOpenAiProvider } from './agent-openai.js';
import {
  PROPOSE_MAX_CHANGES,
  proposeAssistantTurn,
  stageWrite,
  writePolicy
} from './ai-propose.js';

const ASSISTANT_POLICY = writePolicy('assistant');

export const AGENT_MAX_STEPS = 6;
export const AGENT_MAX_CHANGES = PROPOSE_MAX_CHANGES;
// Vercel stops a function at 60s; the reads and the final save need a few seconds too.
const AGENT_BUDGET_MS = 50000;
const MIN_STEP_MS = 4000;
export const AGENT_RATE_LIMIT_DEFAULT = 60;
export const AGENT_RATE_LIMITED = 'AGENT_RATE_LIMITED';

/** Chat turns allowed per hour: AGENT_RATE_LIMIT_PER_HOUR (blank: 60, 0: no limit). */
export function agentRateLimit(raw = process.env.AGENT_RATE_LIMIT_PER_HOUR) {
  if (raw === undefined || String(raw).trim() === '') return AGENT_RATE_LIMIT_DEFAULT;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : AGENT_RATE_LIMIT_DEFAULT;
}

function rateLimitError(limit, retryAfterMs) {
  const minutes = Math.max(1, Math.ceil(retryAfterMs / 60000));
  const e = new Error(`AI 비서는 한 시간에 ${limit}번까지 쓸 수 있습니다. 약 ${minutes}분 뒤에 다시 시도해 주세요.`);
  e.code = AGENT_RATE_LIMITED;
  return e;
}

export function buildSystemPrompt(context) {
  const classes = (context.today_classes || []).map((c) => `${c.class_name}(${c.class_id}${c.start_time ? ' ' + c.start_time : ''})`).join(', ');
  return `당신은 학원 강사의 학생 관리 비서입니다. 강사의 지시를 도구로 처리합니다.

오늘: ${context.today} (${context.weekday})
오늘 수업 반: ${classes || '없음'}

규칙:
- 사실은 도구 결과에서만 가져옵니다. 모르는 내용을 지어내지 않습니다.
- 학생 이름이 나오면 search_students로 찾습니다. 성을 빼거나 별명으로 불러도 찾아봅니다.
- 찾은 학생이 여럿이거나 없으면 추측하지 말고, 후보(이름·학교·반)를 보여 주고 누구인지 되묻습니다.
${ASSISTANT_POLICY.rules}
- 여러 학생을 바꿀 때는 학생마다 도구를 한 번씩 호출합니다.
- 수업 기록(출결·점수·집중도·특이사항 등): get_student_lessons 또는 get_attendance로 그날 기록이 있는지 확인합니다. 있으면 update_lesson(lesson_id), 없으면 save_lesson(student_id·class_id·lesson_date)을 씁니다.
- 반 진도·수업 내용·테스트 제목/만점·시험 범위·반 공지·메모는 save_class_session을 씁니다. 학생 한 명의 점수·출결만 바꿀 때는 save_class_session을 쓰지 않습니다.
- 할 수 없는 일(문자 발송 등 도구가 없는 일)은 할 수 없다고 말하고 해당 화면을 안내합니다.
- "오늘", "어제", "이번 주"는 오늘 날짜를 기준으로 계산합니다.
- 한국어로 짧게 답합니다. 답변 형식은 앱이 그리는 것만: 글머리는 "- ", 소제목은 "##"~"###", 여러 열·비교는 마크다운 표(| 열 |), 강조는 **굵게**, 코드는 백틱 한 쌍 또는 줄 단위 코드블록. 이미지·인용 등 그 밖의 마크다운은 쓰지 않습니다.
- 학생을 언급할 때는 이름 뒤에 [[student:학생ID|이름]]을 붙이면 화면에서 이름이 적힌 링크가 됩니다. 예: 김민수 [[student:STU-0001|김민수]]`;
}

function errorText(e) {
  return e && e.message ? e.message : String(e);
}

/**
 * The provider for one turn. A provider is a function (turn: { system, history, message }) →
 * conversation { send(timeoutMs, { onText, signal }) → { text, toolCalls: [{ id, name, args }],
 * model }, addToolResults([{ id, content, isError }]) }. options.provider may be such a
 * function, or a name: 'anthropic' (agent-anthropic.js) or 'openrouter' (agent-openai.js).
 * Without one, an explicit OpenRouter config means OpenRouter; otherwise ANTHROPIC_API_KEY
 * decides (see getAgentProvider).
 */
function makeProvider(turn, options) {
  if (typeof options.provider === 'function') return options.provider(turn);
  const name = options.provider || (options.config ? 'openrouter' : getAgentProvider());
  if (name === 'anthropic') {
    return createAnthropicProvider(turn, {
      client: options.client,
      model: options.model ?? process.env.AGENT_MODEL,
      effort: options.effort
    });
  }
  return createOpenAiProvider(turn, { ...options, config: options.config || getAgentAiConfig() });
}

/**
 * One chat turn. Read tools run at once, each in its own short transaction (`run`), so the
 * AI wait never holds the DB lock. Write tools go through ai-propose (stageWrite then
 * proposeAssistantTurn) as one pending proposal for the teacher to approve.
 * The turn is counted against the hourly limit before the first AI call.
 * Returns { conversation_id, user_message, message, steps, model }.
 * options: { provider ('anthropic' | 'openrouter' | a provider function, see makeProvider),
 *   budgetMs, maxSteps, rateLimit, now,
 *   onEvent (progress events: { type: 'step', id, tool, label, state, ok }, { type: 'text', delta },
 *     { type: 'text_reset' } when streamed text turned out to come before tool calls,
 *     { type: 'saving' } once the turn can no longer be stopped),
 *   signal (stops the turn: the reservation is released and nothing is saved) }
 *   plus the provider's options (OpenRouter: config, fetch; Anthropic: client, model, effort)
 */
export async function runAgentTurn({ conversationId, message, clientTurnId }, run, options = {}) {
  const text = String(message || '').trim();
  if (!text) throw new Error('메시지를 입력해 주세요.');
  if (options.signal && options.signal.aborted) throw abortedError();
  const deadline = Date.now() + (options.budgetMs || AGENT_BUDGET_MS);
  const maxSteps = options.maxSteps || AGENT_MAX_STEPS;
  const limit = options.rateLimit ?? agentRateLimit();

  const start = await run((api) => {
    // Unless the teacher allowed real names, the model only sees aliases (S1, SCH1…); see lib/ai-alias.js.
    const book = realNameAiOn(api.getSettings()) ? null : createAliasBook(api.getStudents());
    // A removed conversation fails here, before the turn is counted.
    const history = api.getAgentHistory(conversationId || '', undefined, !!book);
    let reserved = null;
    if (limit > 0) {
      const usage = api.reserveAgentTurn(options.now ?? Date.now(), limit);
      if (!usage.ok) throw rateLimitError(limit, usage.retry_after_ms);
      reserved = usage.used_at;
    }
    return { history, context: api.getAgentContext(), reserved, book };
  });
  try {
    const { book } = start;
    const seen = (s) => (book ? book.alias(s) : s);
    const provider = makeProvider({
      system: seen(buildSystemPrompt(start.context)),
      history: book ? start.history.map((h) => ({ ...h, content: seen(h.content) })) : start.history,
      message: seen(text)
    }, options);
    return await finishAgentTurn({ conversationId, clientTurnId, text, provider, deadline, maxSteps, book }, run, options);
  } catch (e) {
    // Nothing was saved, so the turn does not count against the limit.
    if (start.reserved !== null) await run((api) => api.releaseAgentTurn(start.reserved)).catch(() => {});
    throw e;
  }
}

/** The tool loop and the final save of runAgentTurn. */
async function finishAgentTurn({ conversationId, clientTurnId, text, provider, deadline, maxSteps, book }, run, options) {
  const bucket = { pending: [], seen: new Set() };
  const steps = [];
  let reply = '';
  let model = '';
  const { onEvent, signal } = options;
  const emit = (event) => {
    if (!onEvent) return;
    try {
      onEvent(event);
    } catch {
      // A closed client stream must not stop the turn; the signal does that.
    }
  };
  const checkAborted = () => {
    if (signal && signal.aborted) throw abortedError();
  };

  for (let step = 0; step < maxSteps; step++) {
    checkAborted();
    const left = deadline - Date.now();
    if (left < MIN_STEP_MS) break;
    let streamedText = false;
    // The model writes aliases; the app (and the saved reply) get the real names back.
    const stream = book ? createStreamDealiaser(book) : null;
    const onText = onEvent
      ? (delta) => {
        streamedText = true;
        const shown = stream ? stream.push(delta) : delta;
        if (shown) emit({ type: 'text', delta: shown });
      }
      : undefined;
    const res = await provider.send(left, { onText, signal });
    model = res.model;
    if (stream && onText) {
      const rest = stream.flush();
      if (rest) emit({ type: 'text', delta: rest });
    }
    if (!res.toolCalls.length) {
      reply = book ? book.dealias(res.text) : res.text;
      break;
    }
    if (streamedText) emit({ type: 'text_reset' });
    const results = [];
    for (const call of res.toolCalls) {
      checkAborted();
      const found = getAgentTool(call.name);
      const tool = ASSISTANT_POLICY.offers(found) ? found : null;
      const label = tool && tool.progress ? tool.progress : '확인 중';
      emit({ type: 'step', id: call.id, tool: call.name, label, state: 'running' });
      const args = book ? book.dealiasDeep(call.args) : call.args;
      let result;
      if (!tool) {
        result = { error: '없는 도구입니다: ' + call.name };
      } else if (call.args.__unreadable) {
        result = { error: '인자를 JSON으로 읽을 수 없습니다. 다시 호출하세요.' };
      } else if (tool.kind === 'read') {
        try {
          result = await run((api) => tool.call(api, args), { read: true });
        } catch (e) {
          result = { error: errorText(e) };
        }
      } else {
        try {
          result = await stageWrite(run, tool.name, args, bucket, {
            maxChanges: AGENT_MAX_CHANGES,
            queued: ASSISTANT_POLICY.queued,
            aliased: !!book
          });
        } catch (e) {
          result = { error: errorText(e) };
        }
      }
      const ok = !(result && result.error);
      steps.push({ tool: call.name, kind: tool ? tool.kind : 'unknown', ok });
      emit({ type: 'step', id: call.id, tool: call.name, label, state: 'done', ok });
      const outbound = book ? outboundToolResult(result, book) : result;
      results.push({ id: call.id, content: toolResultText(outbound), isError: !ok });
    }
    provider.addToolResults(results);
  }

  if (!reply) {
    reply = bucket.pending.length
      ? '아래 변경 내용을 확인하고 승인해 주세요.'
      : '요청을 끝까지 처리하지 못했습니다. 대상(학생·날짜)을 조금 더 구체적으로 말씀해 주세요.';
  }
  checkAborted();
  // From here the turn is saved even if the client goes away; it finds it again by clientTurnId.
  emit({ type: 'saving' });
  const saved = await proposeAssistantTurn(
    { conversationId, clientTurnId, message: text, reply, calls: bucket.pending },
    run
  );
  return { ...saved, steps, model };
}
