import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { createAliasBook, outboundToolResult, realNameAiOn } from './ai-alias.js';
import { offeredTools, getAgentTool, toolResultText } from './agent-tools.js';
import { proposeConnectorWrite, readWriteMode, writePolicy } from './ai-propose.js';
import { AUDIT_ACTIONS, auditContext } from './audit.js';
import { recordAudit } from './store.js';
import { LMS } from './lms.js';

export const MCP_MESSAGE_PREFIX = LMS.MCP_MESSAGE_PREFIX;

export const MCP_RATE_LIMIT_DEFAULT = 300;

const INSTRUCTIONS = `학원 강사의 학생 관리 시스템입니다.
- 학생 이름이 나오면 search_students로 먼저 찾고, 후보가 여럿이면 추측하지 말고 되묻습니다.
- 사실은 도구 결과에서만 가져옵니다. ID는 추측하지 말고 조회 도구로 찾습니다.
- ID 찾는 순서:
  · 학생(student_id): search_students
  · 반(class_id): list_classes, 반 명단은 get_class_members
  · 수업 기록(lesson_id): get_student_lessons 또는 get_attendance
  · 할 일(task_id): get_today_board 또는 get_student_profile, 상담일지(note_id): get_counseling_notes
  · 보강(makeup_id): get_calendar
  · 진도 계획(plan_id): get_class_plans 또는 get_plan_board
  · 시험대비 기간(exam_period_id): list_exam_periods, 학교 시험(school_exam_id): get_school_exams
${writePolicy('mcp').rules}
- 삭제, 취소, 마감, 덮어쓰기, 여러 건을 한 번에 바꾸는 작업은 실행 전에 대상과 영향 범위(예: 함께 지워지는 기록 수)를 사용자에게 보여 주고 확인을 받습니다.`;

/** Tool calls allowed per hour: MCP_RATE_LIMIT_PER_HOUR (blank: 300, 0: no limit). */
export function mcpRateLimit(raw = process.env.MCP_RATE_LIMIT_PER_HOUR) {
  if (raw === undefined || String(raw).trim() === '') return MCP_RATE_LIMIT_DEFAULT;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : MCP_RATE_LIMIT_DEFAULT;
}

/** MCP tool definitions for a write mode (see writePolicy); read_only hides the write tools. */
export function listTools(mode) {
  return offeredTools('mcp', mode)
    .map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.parameters,
      annotations: t.kind === 'read'
        ? { readOnlyHint: true, destructiveHint: false, openWorldHint: false }
        : { readOnlyHint: false, destructiveHint: t.destructive !== false, idempotentHint: false, openWorldHint: false }
    }));
}

const textResult = (text, isError = false) => (isError
  ? { content: [{ type: 'text', text }], isError: true }
  : { content: [{ type: 'text', text }] });

const errorText = (e) => (e && e.message ? e.message : String(e));

/** Counts one connector call (AgentUsage, kind mcp); the Korean refusal when the hour is used up. */
async function reserveCall(run, limit, now) {
  if (!(limit > 0)) return '';
  const usage = await run((api) => api.reserveAgentTurn(now ?? Date.now(), limit, LMS.AGENT_USAGE_MCP));
  if (usage.ok) return '';
  const minutes = Math.max(1, Math.ceil(usage.retry_after_ms / 60000));
  return `Claude 커넥터는 한 시간에 도구를 ${limit}번까지 쓸 수 있습니다. 약 ${minutes}분 뒤에 다시 시도해 주세요.`;
}

/**
 * One tools/call. Errors come back as isError content with the Korean message, not as a
 * protocol error, so Claude can read them. run: withService-compatible.
 * Every call counts against rateLimit per hour (default: mcpRateLimit()); now: epoch ms (tests).
 * noteCall: optional (toolName) => Promise, used to record ai.send.mcp after the tool is offered.
 */
export async function handleToolCall(name, args, { run, mode, rateLimit, now, noteCall }) {
  const policy = writePolicy('mcp', mode);
  const tool = getAgentTool(name);
  if (!policy.offers(tool)) return textResult('없는 도구입니다: ' + name, true);
  // Record the offered call itself: HTTP body shape must not decide whether the audit row exists.
  if (typeof noteCall === 'function') await noteCall(name);
  const given = args && typeof args === 'object' ? args : {};
  let book = null;
  try {
    const limited = await reserveCall(run, rateLimit ?? mcpRateLimit(), now);
    if (limited) return textResult(limited, true);
    // Same alias path as the in-app agent: Settings real_name_ai off → Claude reads aliases and no
    // counseling body, and an alias it writes back (a task title, a note) becomes the real name again.
    book = await run((api) => (realNameAiOn(api.getSettings()) ? null : createAliasBook(api.getStudents())), { read: true });
    const input = book ? book.dealiasDeep(given) : given;
    let result;
    if (tool.kind === 'read') result = await run((api) => tool.call(api, input), { read: true });
    else result = await proposeConnectorWrite(tool, input, run, policy, { aliased: !!book });
    const outbound = book ? outboundToolResult(result, book) : result;
    return textResult(toolResultText(outbound));
  } catch (e) {
    // An error can name the student it is about; it goes out like any other result.
    const message = errorText(e);
    return textResult(book ? outboundToolResult(message, book) : message, true);
  }
}

/** Audit writer for one authenticated connector request: tool name only, never arguments or results. */
function mcpCallAuditor(req, audit) {
  if (!audit || !audit.wid || !audit.uid) return undefined;
  const ctx = auditContext({ uid: audit.uid }, req);
  return (toolName) => recordAudit(audit.wid, ctx, [{ action: AUDIT_ACTIONS.AI_SEND_MCP, target: String(toolName) }]);
}

/** Low-level MCP server over the agent tools. getMode is read on every request (default: Settings). */
export function createLmsMcpServer({ run, getMode = () => readWriteMode(run), noteCall } = {}) {
  const server = new Server(
    { name: 'students-managing-system', title: '학생 관리 시스템', version: '2.0.0' },
    { capabilities: { tools: {} }, instructions: INSTRUCTIONS }
  );
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: listTools(await getMode()) }));
  server.setRequestHandler(CallToolRequestSchema, async (req) => handleToolCall(
    req.params.name, req.params.arguments, { run, mode: await getMode(), noteCall }
  ));
  return server;
}

/** Stateless Streamable HTTP: a new server and transport per request, JSON responses only. */
export async function handleMcpRequest(req, { run, getMode, authInfo, audit } = {}) {
  const server = createLmsMcpServer({ run, getMode, noteCall: mcpCallAuditor(req, audit) });
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  try {
    await server.connect(transport);
    return await transport.handleRequest(req, authInfo ? { authInfo } : undefined);
  } finally {
    await server.close().catch(() => {});
  }
}
