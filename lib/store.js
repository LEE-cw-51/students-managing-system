import { createRequire } from 'node:module';
import { loadEnv } from './env.js';
import { PUBLIC_API } from './public-api.js';
import { appendAuditFile, auditApi, insertAuditPg, listAuditFile, listAuditPg } from './audit.js';

loadEnv();

const require = createRequire(import.meta.url);
const LMS = require('../src/01_Service.js');

const TZ = process.env.LMS_TZ || 'Asia/Seoul';

function formatNow() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(new Date());
  const get = (t) => parts.find((p) => p.type === t).value;
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}:${get('second')}`;
}

function formatToday() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
}

/** Workspace that held all data before accounts existed (see the accounts migration). */
export const DEFAULT_WORKSPACE_ID = '00000000-0000-0000-0000-000000000001';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether value is a UUID string: the shape of user and workspace ids. */
export function isUuid(value) {
  return typeof value === 'string' && UUID_RE.test(value);
}

export const isWorkspaceId = isUuid;

function requireWorkspaceId(workspaceId) {
  if (!isWorkspaceId(workspaceId)) throw new Error('작업공간을 찾을 수 없습니다.');
  return workspaceId;
}

export async function createPgStore(tx, workspaceId) {
  requireWorkspaceId(workspaceId);
  const loaded = {};
  const dirty = new Set();
  const rows = await tx`select name, rows from lms.kv where workspace_id = ${workspaceId}`;
  rows.forEach((row) => {
    loaded[row.name] = Array.isArray(row.rows) ? row.rows : [];
  });
  Object.keys(LMS.TABLES).forEach((name) => {
    if (!Object.prototype.hasOwnProperty.call(loaded, name)) loaded[name] = [];
  });

  return {
    readTable(name) {
      return loaded[name] || [];
    },
    writeTable(name, next) {
      loaded[name] = next || [];
      dirty.add(name);
    },
    now: formatNow,
    today: formatToday,
    // withService already runs each request in one Postgres transaction.
    transaction(fn) {
      return fn();
    },
    /** Whether anything was written since the tables were loaded (or since the last flush). */
    wrote() {
      return dirty.size > 0;
    },
    async flush() {
      for (const name of dirty) {
        await tx`
          insert into lms.kv (workspace_id, name, rows, updated_at)
          values (${workspaceId}, ${name}, ${tx.json(loaded[name] || [])}, now())
          on conflict (workspace_id, name) do update
          set rows = excluded.rows, updated_at = now()
        `;
      }
      dirty.clear();
    }
  };
}

// Dev-only: LMS_STORE=file keeps data in dev-server/ (no Postgres needed): the default workspace
// in data.json, other workspaces in data-<workspace id>.json.
export function useFileStore() {
  return process.env.LMS_STORE === 'file' && process.env.NODE_ENV !== 'production';
}

// Next.js evaluates this module in more than one server layer (Server Components and
// route handlers). Keep the process-wide map on globalThis so a save and the next
// page load read the same in-memory file store.
const FILE_STORES_KEY = Symbol.for('lms.devFileStores');
function fileStores() {
  if (!globalThis[FILE_STORES_KEY]) globalThis[FILE_STORES_KEY] = new Map();
  return globalThis[FILE_STORES_KEY];
}

function getFileStore(workspaceId) {
  const stores = fileStores();
  if (stores.has(workspaceId)) return stores.get(workspaceId);
  const fs = require('node:fs');
  const path = require('node:path');
  const { createMemoryStore } = require('../tests/memory-store.js');
  const name = workspaceId === DEFAULT_WORKSPACE_ID ? 'data.json' : `data-${workspaceId.toLowerCase()}.json`;
  const file = path.join(process.cwd(), 'dev-server', name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const base = createMemoryStore({ fs, file });
  const store = Object.assign({}, base, { now: formatNow, today: formatToday });
  if (workspaceId === DEFAULT_WORKSPACE_ID && !store.readTable('Students').length) {
    const { seedRich } = require('../scripts/dev-data.js');
    const api = LMS.createService(store);
    api.ensureSchema();
    seedRich(api, formatToday());
  }
  stores.set(workspaceId, store);
  return store;
}

/** Forgets a workspace's cached dev file store (after its file was deleted). Dev file store only. */
export function forgetFileWorkspace(workspaceId) {
  fileStores().delete(workspaceId);
}

/**
 * Runs fn(api) on one workspace's data in a single transaction, serialized per workspace.
 *
 * audit: { actor, ip } (see auditContext). With an actor, the audited service functions
 * (lib/audit.js AUDITED_CALLS) leave a row in lms.audit_logs once the whole run succeeded: in the same
 * Postgres transaction, so an action is never saved without its audit row. Without audit nothing is recorded
 * (tests, scripts).
 *
 * options.read: the caller expects fn only to read. The tables are then loaded without waiting for
 * the workspace lock, so a read neither waits for a save in progress nor holds others up. This is a
 * hint, never a promise: if fn wrote anything after all (or the data needed a schema step), that run
 * is thrown away and fn runs again the ordinary way, under the lock. fn must therefore do nothing
 * but call the service (docs/adr/0004-read-without-workspace-lock.md).
 */
export async function withService(workspaceId, fn, audit = null, options = null) {
  requireWorkspaceId(workspaceId);
  if (typeof fn !== 'function') throw new TypeError('withService(workspaceId, fn)');
  if (useFileStore()) {
    const events = [];
    const audited = !!(audit && audit.actor);
    const store = getFileStore(workspaceId);
    const api = LMS.createService(store);
    // Audit inside the transaction (like Postgres): if the audit write fails, roll back the data.
    return store.transaction(() => {
      api.ensureSchema();
      const result = fn(audited ? auditApi(api, events) : api);
      if (events.length) appendAuditFile(workspaceId, audit, events);
      return result;
    });
  }
  const { getSql } = await import('./db.js');
  return withServiceOn(getSql(), workspaceId, fn, audit, options);
}

/** withService on a given postgres client (withService passes the app's; tests pass their own). */
export async function withServiceOn(sql, workspaceId, fn, audit = null, options = null) {
  requireWorkspaceId(workspaceId);
  const audited = !!(audit && audit.actor);
  if (options && options.read) {
    const unlocked = await readUnlocked(sql, workspaceId, fn, audit, audited);
    if (unlocked) return unlocked.result;
  }
  return sql.begin(async (tx) => {
    const events = [];
    // Temporary, until the accounts contract SQL (supabase/rollout/) is applied: pre-account code takes
    // this single-key lock, which does not conflict with the two-key lock below.
    if (workspaceId === DEFAULT_WORKSPACE_ID) await tx`select pg_advisory_xact_lock(872163)`;
    await tx`select pg_advisory_xact_lock(872163, hashtext(${workspaceId}))`;
    const store = await createPgStore(tx, workspaceId);
    const api = LMS.createService(store);
    api.ensureSchema();
    const result = fn(audited ? auditApi(api, events) : api);
    if (events.length) await insertAuditPg(tx, workspaceId, audit, events);
    await store.flush();
    return result;
  });
}

/**
 * fn on the workspace's tables as one statement read them (a consistent snapshot: a save commits all
 * its tables at once), without the workspace lock. Returns { result }, or null when the run wrote
 * something: nothing of it is kept, and the caller runs fn again under the lock.
 */
async function readUnlocked(sql, workspaceId, fn, audit, audited) {
  const events = [];
  const store = await createPgStore(sql, workspaceId);
  const api = LMS.createService(store);
  api.ensureSchema();
  const result = fn(audited ? auditApi(api, events) : api);
  if (store.wrote()) return null;
  // A view of a student or of counseling notes is still recorded before the answer goes out.
  if (events.length) await insertAuditPg(sql, workspaceId, audit, events);
  return { result };
}

/**
 * withService bound to one workspace (and, with audit, to who is acting), for helpers that take a
 * `run(fn)` argument. run(fn, { read: true }) passes withService's read hint.
 */
export function serviceRunner(workspaceId, audit = null) {
  requireWorkspaceId(workspaceId);
  return (fn, options = null) => withService(workspaceId, fn, audit, options);
}

/**
 * Writes audit rows that do not come from a service call (PDF export, AI send, admin actions,
 * workspace export/delete). events: [{ action, target }]; targets are ids only.
 */
export async function recordAudit(workspaceId, audit, events) {
  requireWorkspaceId(workspaceId);
  const list = Array.isArray(events) ? events : [events];
  if (useFileStore()) return appendAuditFile(workspaceId, audit, list);
  const { getSql } = await import('./db.js');
  return insertAuditPg(getSql(), workspaceId, audit, list);
}

/** Newest-first audit rows of one workspace: { id, workspace_id, actor_id, action, target, at, ip_hash }. */
export async function listAuditLogs(workspaceId, { limit = 200 } = {}) {
  requireWorkspaceId(workspaceId);
  const n = Math.max(1, Math.min(1000, Math.floor(Number(limit)) || 200));
  if (useFileStore()) return listAuditFile(workspaceId, n);
  const { getSql } = await import('./db.js');
  return listAuditPg(getSql(), workspaceId, n);
}

/** Whether the browser may call this service function through /api/[name]. */
export function isPublicApi(api, name) {
  // Only a plain string is a name: anything else would be turned into one when used as a key.
  return typeof name === 'string' && Object.prototype.hasOwnProperty.call(api, name) && typeof api[name] === 'function' && PUBLIC_API.has(name);
}

export { LMS };
