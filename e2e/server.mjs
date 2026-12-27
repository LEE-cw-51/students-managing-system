// Starts the app for the browser scenario: a new database with every migration and the demo class
// (scripts/seed.js), then `next start`. The server must speak SSL, as lib/db.js requires it.

import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { ADMIN } from './account.mjs';

const DB = 'lms_e2e';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const serverUrl = process.env.TEST_DATABASE_URL;
if (!serverUrl) throw new Error('TEST_DATABASE_URL이 없습니다. 버려도 되는 Postgres 서버 주소를 넣으세요(README의 로컬 실행).');

const quiet = { max: 1, onnotice: () => {} };
const admin = postgres(serverUrl, quiet);
await admin.unsafe(`
  do $$
  declare r text;
  begin
    foreach r in array array['anon', 'authenticated', 'service_role', 'lms_app'] loop
      if not exists (select 1 from pg_roles where rolname = r) then
        execute format('create role %I nologin', r);
      end if;
    end loop;
  end $$;
`);
await admin.unsafe(`drop database if exists ${DB} with (force)`);
await admin.unsafe(`create database ${DB}`);
await admin.end();

const url = new URL(serverUrl);
url.pathname = `/${DB}`;
const db = postgres(url.toString(), quiet);
const migrations = path.join(root, 'supabase', 'migrations');
for (const file of fs.readdirSync(migrations).filter((f) => f.endsWith('.sql')).sort()) {
  await db.unsafe(fs.readFileSync(path.join(migrations, file), 'utf8'));
}
await db.end();

// Set here, so a developer's .env.local (the real database) is never used: it fills only unset names.
const env = {
  ...process.env,
  DATABASE_URL: url.toString(),
  AUTH_SECRET: 'e2e-only-secret-0123456789-0123456789',
  ADMIN_EMAIL: ADMIN.email,
  LMS_PASSWORD: ADMIN.password
};
execFileSync(process.execPath, ['scripts/seed.js'], { cwd: root, env, stdio: 'inherit' });

const next = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--port', process.env.PORT], { cwd: root, env, stdio: 'inherit' });
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => next.kill(signal));
next.on('exit', (code) => process.exit(code ?? 0));
