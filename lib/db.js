import postgres from 'postgres';
import { loadEnv } from './env.js';

loadEnv();

/**
 * Connections one server instance may open. One instance serves several requests at once, and a save
 * keeps its connection from `begin` until it commits, including while it waits for the workspace lock.
 * With a single connection every other query of the instance queued behind that save: the lock-free
 * reads (docs/adr/0004-read-without-workspace-lock.md) and the session check of every request. Three
 * leaves one free while two saves are in progress. The Supabase pooler takes 200 clients on the
 * smallest plan, so this is far from the limit; raise it with care.
 */
export const DB_POOL_MAX = 3;

let sql;

export function getSql() {
  if (sql) return sql;
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error('DATABASE_URL이 없습니다. .env.local을 확인하세요.');
  }
  sql = postgres(url, {
    ssl: 'require',
    max: DB_POOL_MAX,
    idle_timeout: 20,
    connect_timeout: 20,
    prepare: false
  });
  return sql;
}
