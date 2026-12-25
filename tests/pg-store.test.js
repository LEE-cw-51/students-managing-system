'use strict';

// withService on a real Postgres: reads that skip the workspace lock (options.read) and what happens
// when such a "read" writes after all. Needs TEST_DATABASE_URL like tests/pg-migration.test.js;
// skipped otherwise. Each test makes and drops its own database.

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const BASE_URL = process.env.TEST_DATABASE_URL;
const root = path.join(__dirname, '..');
const MIGRATIONS = fs.readdirSync(path.join(root, 'supabase', 'migrations')).filter((f) => f.endsWith('.sql')).sort();
const STUDENT = { grade: '중2', parent_phone: '010-0000-0000', enrollment_date: '2026-03-01', status: '재원' };
const ACTOR = '11111111-1111-4111-8111-111111111111';

/** 'done' once p settles, 'waiting' if it has not after ms. */
const within = (p, ms) => Promise.race([
  p.then(() => 'done', () => 'done'),
  new Promise((resolve) => setTimeout(() => resolve('waiting'), ms))
]);

describe('withService on Postgres', { skip: !BASE_URL && 'TEST_DATABASE_URL not set' }, () => {
  let postgres;
  let admin;
  let store;
  let LMS;
  let WID;
  const open = [];

  before(async () => {
    postgres = require('postgres');
    store = require('../lib/store.js');
    LMS = store.LMS;
    WID = store.DEFAULT_WORKSPACE_ID;
    admin = postgres(BASE_URL, { max: 1, onnotice: () => {} });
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
  });

  after(async () => {
    for (const { sql, name } of open) {
      await sql.end({ timeout: 5 });
      await admin.unsafe(`drop database if exists "${name}" with (force)`);
    }
    if (admin) await admin.end({ timeout: 5 });
  });

  /** A new database with every migration applied, as a fresh install has it. */
  async function freshDb() {
    const name = `lms_store_${crypto.randomBytes(4).toString('hex')}`;
    await admin.unsafe(`create database "${name}"`);
    const url = new URL(BASE_URL);
    url.pathname = `/${name}`;
    const sql = postgres(url.toString(), { max: 4, onnotice: () => {} });
    open.push({ sql, name });
    for (const file of MIGRATIONS) {
      const conn = await sql.reserve();
      try {
        await conn.unsafe(fs.readFileSync(path.join(root, 'supabase', 'migrations', file), 'utf8'));
      } finally {
        conn.release();
      }
    }
    return sql;
  }

  /** Takes the workspace lock the way a save does, on its own connection. Returns the release. */
  async function holdLock(sql) {
    const conn = await sql.reserve();
    await conn.unsafe('begin');
    await conn`select pg_advisory_xact_lock(872163)`;
    await conn`select pg_advisory_xact_lock(872163, hashtext(${WID}))`;
    return async () => {
      await conn.unsafe('commit');
      conn.release();
    };
  }

  const names = (list) => list.map((s) => s.name);
  const stored = async (sql, table) => {
    const rows = await sql`select rows from lms.kv where workspace_id = ${WID} and name = ${table}`;
    return rows[0] ? rows[0].rows : [];
  };

  it('a read does not wait for a save in progress; an ordinary call does', async () => {
    const sql = await freshDb();
    await store.withServiceOn(sql, WID, (api) => api.createStudent({ ...STUDENT, name: '첫째' }));
    const release = await holdLock(sql);
    let calls = 0;
    const read = store.withServiceOn(sql, WID, (api) => { calls += 1; return api.getStudentList({}); }, null, { read: true });
    assert.equal(await within(read, 5000), 'done', 'read while the lock is held');
    assert.deepEqual(names(await read), ['첫째']);
    assert.equal(calls, 1);

    const ordinary = store.withServiceOn(sql, WID, (api) => api.getStudentList({}));
    assert.equal(await within(ordinary, 400), 'waiting', 'a call without the read hint queues behind the lock');
    await release();
    assert.deepEqual(names(await ordinary), ['첫째']);
  });

  it('with the app\'s pool size, a read gets through while saves of the same instance are pending', async () => {
    const { DB_POOL_MAX } = require('../lib/db.js');
    const sql = await freshDb();
    await store.withServiceOn(sql, WID, (api) => api.createStudent({ ...STUDENT, name: '첫째' }));
    // One server instance: its own client, as lib/db.js opens it.
    const url = new URL(BASE_URL);
    url.pathname = `/${open[open.length - 1].name}`;
    const instance = postgres(url.toString(), { max: DB_POOL_MAX, onnotice: () => {} });
    try {
      const release = await holdLock(sql);
      // Every connection but one is taken by a save waiting for the lock. At least one save, so a
      // pool of one (where the read would have no connection left) fails here.
      const pending = Math.max(1, DB_POOL_MAX - 1);
      const saves = [];
      for (let i = 1; i <= pending; i++) {
        saves.push(store.withServiceOn(instance, WID, (api) => api.createStudent({ ...STUDENT, name: `대기 ${i}` })));
      }
      await new Promise((resolve) => setTimeout(resolve, 300));
      const read = store.withServiceOn(instance, WID, (api) => api.getStudentList({}), null, { read: true });
      assert.equal(await within(read, 5000), 'done', 'a read while this instance has saves pending');
      assert.deepEqual(names(await read), ['첫째']);
      await release();
      await Promise.all(saves);
      assert.equal((await stored(sql, 'Students')).length, 1 + pending);
    } finally {
      await instance.end({ timeout: 5 });
    }
  });

  it('a call marked read that writes is run again under the lock and saved once', async () => {
    const sql = await freshDb();
    await store.withServiceOn(sql, WID, (api) => api.createStudent({ ...STUDENT, name: '첫째' }));
    let calls = 0;
    const made = await store.withServiceOn(sql, WID, (api) => { calls += 1; return api.createStudent({ ...STUDENT, name: '둘째' }); }, null, { read: true });
    assert.equal(calls, 2, 'once without the lock (thrown away), once under it');
    const students = await stored(sql, 'Students');
    assert.deepEqual(names(students), ['첫째', '둘째']);
    assert.equal(new Set(students.map((s) => s.student_id)).size, 2);
    assert.equal(made.student_id, students[1].student_id);

    // The second run really is the locked one: it waits while a save holds the lock.
    const release = await holdLock(sql);
    const third = store.withServiceOn(sql, WID, (api) => api.createStudent({ ...STUDENT, name: '셋째' }), null, { read: true });
    assert.equal(await within(third, 400), 'waiting');
    assert.deepEqual(names(await stored(sql, 'Students')), ['첫째', '둘째']);
    await release();
    await third;
    assert.deepEqual(names(await stored(sql, 'Students')), ['첫째', '둘째', '셋째']);
  });

  it('the first read of a new workspace still records the schema version', async () => {
    const sql = await freshDb();
    assert.deepEqual(await stored(sql, '_Meta'), []);
    assert.deepEqual(await store.withServiceOn(sql, WID, (api) => api.getStudentList({}), null, { read: true }), []);
    assert.equal(LMS.schemaVersionOf(await stored(sql, '_Meta')), LMS.SCHEMA_VERSION);
  });

  it('an audited view leaves its row without the lock; a failed one leaves none', async () => {
    const sql = await freshDb();
    const student = await store.withServiceOn(sql, WID, (api) => api.createStudent({ ...STUDENT, name: '첫째' }));
    const audit = { actor: ACTOR, ip: '203.0.113.9' };
    const release = await holdLock(sql);
    const seen = store.withServiceOn(sql, WID, (api) => api.getStudent(student.student_id), audit, { read: true });
    assert.equal(await within(seen, 5000), 'done');
    assert.equal((await seen).name, '첫째');
    await assert.rejects(store.withServiceOn(sql, WID, (api) => api.getStudent('STU_999999'), audit, { read: true }), /학생 정보를 찾을 수 없습니다/);
    await release();
    const rows = await sql`select actor_id, action, target from lms.audit_logs where workspace_id = ${WID} order by id`;
    assert.deepEqual(rows.map((r) => [r.actor_id, r.action, r.target]), [[ACTOR, 'student.view', student.student_id]]);
  });

  it('an audited view that also wrote is recorded once, by the run under the lock', async () => {
    const sql = await freshDb();
    const student = await store.withServiceOn(sql, WID, (api) => api.createStudent({ ...STUDENT, name: '첫째' }));
    const audit = { actor: ACTOR, ip: '203.0.113.9' };
    let calls = 0;
    const seen = await store.withServiceOn(sql, WID, (api) => {
      calls += 1;
      api.saveSettings({ academy_name: '조회라더니 저장' });
      return api.getStudent(student.student_id);
    }, audit, { read: true });
    assert.equal(calls, 2);
    assert.equal(seen.name, '첫째');
    const rows = await sql`select action, target from lms.audit_logs where workspace_id = ${WID} order by id`;
    // The run that was thrown away left nothing: each action is there once, from the run that counted.
    assert.deepEqual(rows.map((r) => [r.action, r.target]), [['settings.save', ''], ['student.view', student.student_id]]);
    const settings = await store.withServiceOn(sql, WID, (api) => api.getSettings(), null, { read: true });
    assert.equal(settings.academy_name, '조회라더니 저장');
  });

  it('a proposal read back from jsonb is still the card that was stored: it applies, and a changed text holds it', async () => {
    const { APP_SESSION, propose, apply } = require('../lib/proposals.js');
    const sql = await freshDb();
    const run = (fn, options) => store.withServiceOn(sql, WID, fn, null, options);
    const { student_id } = await run((api) => api.createStudent({ ...STUDENT, name: '첫째', memo: '처음 메모' }));
    const text = `${'가'.repeat(45)} 뒤쪽 글`;
    const put = async (memo) => (await propose(APP_SESSION, {
      message: '메모', reply: '확인해 주세요.', calls: [{ tool: 'update_student', args: { student_id, memo, school: '한빛중' } }]
    }, run)).message.proposal.proposal_id;
    const memo = () => run((api) => api.getStudent(student_id).memo, { read: true });

    const first = await put(text);
    const [row] = await stored(sql, 'AgentProposals');
    assert.notDeepEqual(Object.keys(row.calls[0].details[0]), ['label', 'before', 'after', 'long'], 'jsonb rearranged the keys');
    assert.equal((await apply(APP_SESSION, { proposal_id: first }, run)).status, 'applied');
    assert.equal(await memo(), text);

    const second = await put('둘째 제안');
    await run((api) => api.updateStudent({ ...api.getStudent(student_id), memo: '강사가 고친 메모' }));
    await assert.rejects(() => apply(APP_SESSION, { proposal_id: second }, run), { code: LMS.AGENT_PROPOSAL_STALE });
    assert.equal(await memo(), '강사가 고친 메모');
    const kept = (await stored(sql, 'AgentProposals')).find((p) => p.proposal_id === second);
    assert.equal(kept.status, 'pending');
    assert.match(kept.calls[0].text, /강사가 고친 메모 → 둘째 제안/);
    assert.equal((await apply(APP_SESSION, { proposal_id: second }, run)).status, 'applied');
    assert.equal(await memo(), '둘째 제안');
  });
});
