// Data lifecycle for a whole workspace: the owner downloads it (JSON / CSV) or deletes it for good
// (a teacher leaving the service). Both are manual, owner-only, confirmed and audit-logged; nothing here
// runs by itself. Student-level purge lives in the service layer (src/24_Lifecycle.js purgeStudent).
import fs from 'node:fs';
import path from 'node:path';
import { AUDIT_ACTIONS, insertAuditPg, appendAuditFile } from './audit.js';
import { DEFAULT_WORKSPACE_ID, LMS, forgetFileWorkspace, isUuid, recordAudit, useFileStore, withService } from './store.js';

/** The phrase the owner types to delete the workspace (the UI shows it; the server checks it). */
export const WORKSPACE_DELETE_PHRASE = '작업공간 영구 삭제';

/** CSV downloads: file key -> table name. */
export const CSV_TABLES = Object.freeze({
  students: 'Students',
  classes: 'Classes',
  class_members: 'StudentClasses',
  lessons: 'Lessons',
  counseling_notes: 'CounselingNotes'
});

/** An error whose message is safe to show the user; status is the HTTP status a route should answer. */
export function workspaceError(message, status = 400, code = 'WORKSPACE_ERROR') {
  const e = new Error(message);
  e.expose = true;
  e.status = status;
  e.code = code;
  return e;
}

// ---------- Who may do it: the workspace's owner ----------

const accountsFile = () => path.join(process.cwd(), 'dev-server', 'accounts.json');

function readAccountsFile() {
  const empty = { users: [], workspaces: [], members: [], invites: [] };
  try {
    return Object.assign(empty, JSON.parse(fs.readFileSync(accountsFile(), 'utf8')));
  } catch (e) {
    return empty;
  }
}

/** 'owner', 'member' or null: the user's role in the workspace. */
export async function workspaceRoleOf(userId, workspaceId) {
  if (!isUuid(userId) || !isUuid(workspaceId)) return null;
  if (useFileStore()) {
    const m = readAccountsFile().members.find((x) => x.user_id === userId && x.workspace_id === workspaceId);
    return m ? m.role : null;
  }
  const { getSql } = await import('./db.js');
  const rows = await getSql()`select role from lms.workspace_members where workspace_id = ${workspaceId} and user_id = ${userId}`;
  return rows[0] ? rows[0].role : null;
}

/** Throws a 403 unless the session's user owns the session's workspace. */
export async function requireOwner(session) {
  if (!session || (await workspaceRoleOf(session.uid, session.wid)) !== 'owner') {
    throw workspaceError('작업공간 소유자만 사용할 수 있습니다.', 403, 'OWNER_ONLY');
  }
}

// ---------- Export ----------

function csvCell(value) {
  let s = value === undefined || value === null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
  // A cell a spreadsheet would run as a formula starts with ' instead.
  if (/^[=+@\t\r]/.test(s) || /^-[^0-9.]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** CSV text (UTF-8 with BOM so Excel reads Korean) of rows under the given columns. */
export function toCsv(columns, rows) {
  const lines = [columns.join(',')];
  rows.forEach((row) => lines.push(columns.map((c) => csvCell(row[c])).join(',')));
  return '\ufeff' + lines.join('\r\n') + '\r\n';
}

/** The caller's own workspace as { format_version, schema_version, exported_at, tables }. Check requireOwner first. */
export async function readWorkspaceExport(workspaceId) {
  return withService(workspaceId, (api) => api.exportWorkspaceData(), null, { read: true });
}

/**
 * Builds one download: format 'json' (every table) or 'csv' (with `table`: a CSV_TABLES key).
 * Returns { filename, contentType, body }. Reads only `workspaceId`'s data.
 */
export async function buildExport(workspaceId, { format, table } = {}) {
  const data = await readWorkspaceExport(workspaceId);
  const stamp = String(data.exported_at || '').slice(0, 10).replace(/-/g, '');
  if (format === 'json') {
    return {
      filename: `lms-export-${stamp}.json`,
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify({ ...data, workspace_id: workspaceId }, null, 2)
    };
  }
  if (format === 'csv' && Object.prototype.hasOwnProperty.call(CSV_TABLES, table)) {
    const name = CSV_TABLES[table];
    return {
      filename: `lms-${table}-${stamp}.csv`,
      contentType: 'text/csv; charset=utf-8',
      body: toCsv(LMS.TABLES[name], data.tables[name] || [])
    };
  }
  throw workspaceError('내보내기 형식이 올바르지 않습니다.');
}

/** Audit target for an export: 'json' or 'csv:<table>'. */
export function exportAuditTarget({ format, table }) {
  return format === 'csv' ? `csv:${table}` : 'json';
}

export async function exportWorkspace(session, ctx, options) {
  await requireOwner(session);
  const file = await buildExport(session.wid, options);
  await recordAudit(session.wid, ctx, [{ action: AUDIT_ACTIONS.WORKSPACE_EXPORT, target: exportAuditTarget(options) }]);
  return file;
}

// ---------- Workspace deletion ----------

/**
 * Deletes the workspace for good: every lms.kv row (all students, classes, lessons, counseling,
 * reports, AI history, Claude grants), the invites for it, its membership rows and the workspace row.
 * What stays: the audit rows for it (ids and action names only, see lms.audit_logs) and the user
 * accounts, which may now have no workspace (the operator removes them if the person leaves the service).
 * The workspace id is never reused. Owner-only, and `confirm` must be WORKSPACE_DELETE_PHRASE.
 * Returns { workspace_id, removed_members, orphaned_user_ids }.
 */
export async function deleteWorkspace(session, ctx, { confirm } = {}) {
  await requireOwner(session);
  const workspaceId = session.wid;
  if (workspaceId === DEFAULT_WORKSPACE_ID) {
    throw workspaceError('기본 작업공간은 삭제할 수 없습니다. 운영자에게 문의해 주세요.', 400, 'DEFAULT_WORKSPACE');
  }
  if (String(confirm || '').trim() !== WORKSPACE_DELETE_PHRASE) {
    throw workspaceError(`확인 문구가 일치하지 않아 삭제하지 않았습니다. "${WORKSPACE_DELETE_PHRASE}"를 입력해 주세요.`);
  }
  const events = [{ action: AUDIT_ACTIONS.WORKSPACE_DELETE, target: workspaceId }];

  if (useFileStore()) {
    const state = readAccountsFile();
    const members = state.members.filter((m) => m.workspace_id === workspaceId);
    state.members = state.members.filter((m) => m.workspace_id !== workspaceId);
    state.invites = state.invites.filter((i) => i.workspace_id !== workspaceId);
    state.workspaces = state.workspaces.filter((w) => w.id !== workspaceId);
    fs.mkdirSync(path.dirname(accountsFile()), { recursive: true });
    fs.writeFileSync(accountsFile(), JSON.stringify(state, null, 2));
    fs.rmSync(path.join(process.cwd(), 'dev-server', `data-${workspaceId.toLowerCase()}.json`), { force: true });
    forgetFileWorkspace(workspaceId);
    appendAuditFile(workspaceId, ctx, events);
    const orphans = members.map((m) => m.user_id).filter((id) => !state.members.some((m) => m.user_id === id));
    return { workspace_id: workspaceId, removed_members: members.length, orphaned_user_ids: orphans };
  }

  const { getSql } = await import('./db.js');
  return getSql().begin(async (tx) => {
    // Same locks as withService (workspace) and the accounts code, in that order, so nothing writes meanwhile.
    await tx`select pg_advisory_xact_lock(872163, hashtext(${workspaceId}))`;
    await tx`select pg_advisory_xact_lock(872164)`;
    await tx`delete from lms.kv where workspace_id = ${workspaceId}`;
    await tx`delete from lms.invites where workspace_id = ${workspaceId}`;
    const members = await tx`delete from lms.workspace_members where workspace_id = ${workspaceId} returning user_id`;
    await tx`delete from lms.workspaces where id = ${workspaceId}`;
    const ids = members.map((m) => m.user_id);
    const orphans = ids.length
      ? await tx`
          select u.id from lms.users u
          where u.id in ${tx(ids)} and not exists (select 1 from lms.workspace_members m where m.user_id = u.id)
        `
      : [];
    await insertAuditPg(tx, workspaceId, ctx, events);
    return { workspace_id: workspaceId, removed_members: ids.length, orphaned_user_ids: orphans.map((o) => o.id) };
  });
}
