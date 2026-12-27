// Audit log: who did what to which record. Rows hold ids and action names only, never a student's name
// or counseling text: `target` must look like an id (cleanTarget) or it is stored as ''.
//
// This file has no store imports (lib/store.js imports it). It knows what to record (AUDITED_CALLS,
// auditApi) and how to write rows to Postgres (insertAuditPg) or to the dev file (appendAuditFile);
// lib/store.js picks the backend and calls them from withService / recordAudit.
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TARGET_RE = /^[A-Za-z0-9_.:-]{1,64}$/;
const ACTION_RE = /^[a-z_]+(\.[a-z_]+)*$/;

/** Action names written to lms.audit_logs.action. */
export const AUDIT_ACTIONS = Object.freeze({
  STUDENT_VIEW: 'student.view',
  STUDENT_CREATE: 'student.create',
  STUDENT_EDIT: 'student.edit',
  STUDENT_PURGE: 'student.purge',
  COUNSELING_VIEW: 'counseling.view',
  COUNSELING_SAVE: 'counseling.save',
  COUNSELING_DELETE: 'counseling.delete',
  CLASS_DELETE: 'class.delete',
  SETTINGS_SAVE: 'settings.save',
  CONNECTOR_DISCONNECT: 'connector.disconnect',
  REPORT_EXPORT_PDF: 'report.export_pdf',
  WORKSPACE_EXPORT: 'workspace.export',
  WORKSPACE_DELETE: 'workspace.delete',
  AI_SEND_AGENT: 'ai.send.agent',
  AI_SEND_MONTHLY_REPORT: 'ai.send.monthly_report',
  AI_SEND_CLASS_PLAN: 'ai.send.class_plan',
  AI_SEND_MCP: 'ai.send.mcp',
  ADMIN_INVITE: 'admin.invite',
  ADMIN_USER_DISABLE: 'admin.user_disable',
  ADMIN_USER_ENABLE: 'admin.user_enable',
  ADMIN_USER_RESET: 'admin.user_reset',
  ADMIN_USER_TWO_FACTOR_RESET: 'admin.user_two_factor_reset'
});

/** A target worth storing: id-shaped text, else ''. */
export function cleanTarget(value) {
  const s = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
  return TARGET_RE.test(s) ? s : '';
}

function idOf(value, field = 'student_id') {
  if (value && typeof value === 'object') return cleanTarget(value[field]);
  return cleanTarget(value);
}

const first = (field) => (args) => [idOf(args[0], field)];
const none = () => [''];

/**
 * Service functions that leave an audit row when they finish without throwing. Each rule maps
 * (args, result) to the targets (ids) the call touched; one row is written per target.
 */
const AUDITED_CALLS = {
  getStudent: { action: AUDIT_ACTIONS.STUDENT_VIEW, targets: first('student_id') },
  getStudentOverview: { action: AUDIT_ACTIONS.STUDENT_VIEW, targets: first('student_id') },
  getStudentReports: { action: AUDIT_ACTIONS.STUDENT_VIEW, targets: first('student_id') },
  // One student's own records. The student screen asks for each as its tab, month or range is opened,
  // and the Claude connector and the assistant can ask for any of them alone: one row per request.
  getStudentLessons: { action: AUDIT_ACTIONS.STUDENT_VIEW, targets: first('student_id') },
  getStudentHomework: { action: AUDIT_ACTIONS.STUDENT_VIEW, targets: first('student_id') },
  getStudentGrades: { action: AUDIT_ACTIONS.STUDENT_VIEW, targets: first('student_id') },
  getStudentAttendanceMonth: { action: AUDIT_ACTIONS.STUDENT_VIEW, targets: first('student_id') },
  getMonthlyStats: { action: AUDIT_ACTIONS.STUDENT_VIEW, targets: first('student_id') },
  getCounselingNotes: { action: AUDIT_ACTIONS.COUNSELING_VIEW, targets: first('student_id') },
  listCounselingNotes: { action: AUDIT_ACTIONS.COUNSELING_VIEW, targets: (args) => [idOf(args[0], 'student_id')] },
  createStudent: { action: AUDIT_ACTIONS.STUDENT_CREATE, targets: (args, result) => [idOf(result, 'student_id')] },
  updateStudent: { action: AUDIT_ACTIONS.STUDENT_EDIT, targets: first('student_id') },
  saveStudentTextbooks: { action: AUDIT_ACTIONS.STUDENT_EDIT, targets: first('student_id') },
  archiveStudent: { action: AUDIT_ACTIONS.STUDENT_EDIT, targets: first('student_id') },
  setStudentsStatus: {
    action: AUDIT_ACTIONS.STUDENT_EDIT,
    targets: (args) => (args[0] && Array.isArray(args[0].student_ids) ? args[0].student_ids.map((id) => idOf(id)) : [])
  },
  promoteGrades: {
    action: AUDIT_ACTIONS.STUDENT_EDIT,
    targets: (args, result) => (result && Array.isArray(result.updated) ? result.updated.map((u) => idOf(u, 'student_id')) : [])
  },
  saveCounselingNote: { action: AUDIT_ACTIONS.COUNSELING_SAVE, targets: (args, result) => [idOf(result, 'student_id')] },
  deleteCounselingNote: { action: AUDIT_ACTIONS.COUNSELING_DELETE, targets: first('note_id') },
  purgeStudent: { action: AUDIT_ACTIONS.STUDENT_PURGE, targets: first('student_id') },
  deleteClass: { action: AUDIT_ACTIONS.CLASS_DELETE, targets: first('class_id') },
  // Owner-only workspace changes (docs/adr/0003-workspace-roles.md). A settings save has no target: which keys changed is not recorded.
  saveSettings: { action: AUDIT_ACTIONS.SETTINGS_SAVE, targets: none },
  disconnectAllMcpConnections: { action: AUDIT_ACTIONS.CONNECTOR_DISCONNECT, targets: none },
  // The connection that was cut, by its grant id; nothing when there was no such connection.
  revokeMcpConnection: { action: AUDIT_ACTIONS.CONNECTOR_DISCONNECT, targets: (args, result) => (result ? [idOf(args[0])] : []) }
};

export const AUDITED_CALL_NAMES = Object.freeze(Object.keys(AUDITED_CALLS));

/** Adds one event per target, once per (action, target) in the same request. A call with no usable id still leaves one row. */
function collect(events, rule, args, result) {
  let targets;
  try {
    targets = rule.targets(args, result);
  } catch (e) {
    targets = [''];
  }
  if (!targets.length) return;
  for (const target of targets) {
    const t = cleanTarget(target);
    if (!events.some((e) => e.action === rule.action && e.target === t)) events.push({ action: rule.action, target: t });
  }
}

/**
 * Makes the audited functions of this service object also report to `events`, and returns it.
 *
 * The object itself is changed, not a copy: an approved assistant proposal runs its changes on this
 * same object (src/07_Agent.js `svc().api`), so a class the assistant deleted on approval leaves the
 * same row as one deleted on the class screen. The service's own modules call each other directly,
 * not through this object, and collect() keeps one row per action and target in a request.
 */
export function auditApi(api, events) {
  for (const [name, rule] of Object.entries(AUDITED_CALLS)) {
    const fn = api[name];
    if (typeof fn !== 'function') continue;
    api[name] = function audited(...args) {
      const result = fn.apply(api, args);
      collect(events, rule, args, result);
      return result;
    };
  }
  return api;
}

/**
 * Keyed hash of an IP address (not reversible without AUTH_SECRET): '' when the IP is unknown
 * or AUTH_SECRET is unset (no hardcoded fallback key; same fail-closed stance as signing).
 */
export function hashIp(ip) {
  const value = String(ip || '').trim();
  if (!value || value === 'unknown' || !net.isIP(value)) return '';
  const key = String(process.env.AUTH_SECRET || '').trim();
  if (!key) return '';
  return crypto.createHmac('sha256', key).update(`audit-ip:${value}`).digest('hex').slice(0, 32);
}

function requestIp(headers) {
  if (!headers || typeof headers.get !== 'function') return '';
  const candidates = [headers.get('x-real-ip'), String(headers.get('x-forwarded-for') || '').split(',')[0]];
  for (const raw of candidates) {
    const ip = String(raw || '').trim().slice(0, 64);
    if (net.isIP(ip)) return ip;
  }
  return '';
}

/** { actor, ip } for a signed-in session and (optionally) the request it came in on. */
export function auditContext(session, req) {
  return { actor: session && session.uid ? session.uid : null, ip: requestIp(req && req.headers) };
}

/** Rows ready to insert; events with an unknown action name are dropped. */
export function auditRows(workspaceId, ctx, events) {
  const actor = ctx && UUID_RE.test(String(ctx.actor || '')) ? String(ctx.actor) : null;
  const ipHash = hashIp(ctx && ctx.ip);
  return (events || [])
    .filter((e) => e && ACTION_RE.test(String(e.action || '')))
    .map((e) => ({
      workspace_id: workspaceId,
      actor_id: actor,
      action: e.action,
      target: cleanTarget(e.target),
      ip_hash: ipHash
    }));
}

export async function insertAuditPg(tx, workspaceId, ctx, events) {
  const rows = auditRows(workspaceId, ctx, events);
  if (!rows.length) return 0;
  await tx`insert into lms.audit_logs ${tx(rows, 'workspace_id', 'actor_id', 'action', 'target', 'ip_hash')}`;
  return rows.length;
}

export async function listAuditPg(sql, workspaceId, limit) {
  const rows = await sql`
    select id, workspace_id, actor_id, action, target, at, ip_hash
    from lms.audit_logs where workspace_id = ${workspaceId}
    order by at desc, id desc limit ${limit}
  `;
  return rows.map((r) => ({ ...r, id: Number(r.id), at: r.at instanceof Date ? r.at.toISOString() : r.at }));
}

// ---------- Dev file backend (LMS_STORE=file): dev-server/audit-logs.json, all workspaces in one file ----------

const fileOf = () => path.join(process.cwd(), 'dev-server', 'audit-logs.json');

function readFile() {
  try {
    const parsed = JSON.parse(fs.readFileSync(fileOf(), 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

export function appendAuditFile(workspaceId, ctx, events) {
  const rows = auditRows(workspaceId, ctx, events);
  if (!rows.length) return 0;
  const all = readFile();
  let id = all.reduce((max, r) => Math.max(max, Number(r.id) || 0), 0);
  const at = new Date().toISOString();
  rows.forEach((r) => all.push({ id: ++id, ...r, at }));
  fs.mkdirSync(path.dirname(fileOf()), { recursive: true });
  fs.writeFileSync(fileOf(), JSON.stringify(all, null, 2));
  return rows.length;
}

export function listAuditFile(workspaceId, limit) {
  return readFile()
    .filter((r) => r.workspace_id === workspaceId)
    .sort((a, b) => b.id - a.id)
    .slice(0, limit);
}
