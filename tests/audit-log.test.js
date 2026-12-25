'use strict';

// Audit log on the dev file store (LMS_STORE=file): same code path as Postgres except the final insert.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Workspace data, accounts and audit rows live under dev-server/ with the file store: keep them in a temp folder.
// Must run before lib/store.js is loaded.
const originalCwd = process.cwd();
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lms-audit-'));
process.chdir(dataDir);
process.env.LMS_STORE = 'file';
process.env.AUTH_SECRET = 'test-secret';
process.env.NODE_ENV = 'test';
delete process.env.AI_API_KEY;
delete process.env.ANTHROPIC_API_KEY;

const stubs = require('./next-stubs.js');
stubs.install();

const { withService, recordAudit, listAuditLogs } = require('../lib/store.js');
const { bootstrapAdmin, createInvite, acceptInvite } = require('../lib/accounts.js');
const { SESSION_COOKIE } = require('../lib/auth.js');
const { sign } = require('../lib/signing.js');
const { AUDIT_ACTIONS, AUDITED_CALL_NAMES, cleanTarget, hashIp, auditRows } = require('../lib/audit.js');
const { adminRoute } = require('../lib/admin-api.js');

after(() => {
  process.chdir(originalCwd);
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const ORIGIN = 'https://lms.test';
const NAME = '비밀이름';
const PHONE = '010-9999-8888';
const MEMO = '아주특이한메모내용';
const COUNSEL = '상담원문절대저장금지';
const STUDENT = { grade: '중2', parent_phone: PHONE, enrollment_date: '2026-03-01', status: '재원', memo: MEMO };
const sessionOf = ({ user, workspaceId }) => ({ uid: user.id, wid: workspaceId, ver: user.session_version, email: user.email, role: user.role });
const ip = '203.0.113.9';

function post(url, body, headers = {}) {
  return new Request(ORIGIN + url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, 'x-forwarded-for': ip, ...headers },
    body: JSON.stringify(body)
  });
}

function signIn(session) {
  stubs.jar.clear();
  stubs.jar.set(SESSION_COOKIE, sign({ uid: session.uid, wid: session.wid, ver: session.ver, at: Date.now() }, 'session'));
}

const dispatcherP = import('../app/api/[name]/route.js');
async function callApi(name, ...args) {
  const { POST } = await dispatcherP;
  const res = await POST(post(`/api/${name}`, { args }), { params: Promise.resolve({ name }) });
  return { status: res.status, body: await res.json() };
}

let admin;
let a;
let b;
let student;

const actions = async (wid) => (await listAuditLogs(wid)).map((r) => `${r.action}:${r.target}`).reverse();
const rowsOf = (wid) => listAuditLogs(wid);

before(async () => {
  admin = sessionOf(await bootstrapAdmin({ email: 'admin@test.local', password: 'admin-pass-1' }));
  const mk = async (email) => sessionOf(await acceptInvite((await createInvite({ email })).token, { password: 'teacher-pass-1' }));
  a = await mk('a@test.local');
  b = await mk('b@test.local');
  student = await withService(a.wid, (api) => api.createStudent({ ...STUDENT, name: NAME }));
});

describe('audit rows from the service choke point', () => {
  it('records nothing without an actor, and nothing for calls that are not audited', async () => {
    await withService(a.wid, (api) => api.getStudent(student.student_id));
    await withService(a.wid, (api) => api.getStudentList({}), { actor: a.uid });
    assert.deepEqual(await rowsOf(a.wid), []);
  });

  it('writes an audit row when a student is edited, with actor, action, id and a hashed IP', async () => {
    await withService(a.wid, (api) => api.updateStudent({ ...STUDENT, student_id: student.student_id, name: NAME, grade: '중3' }), { actor: a.uid, ip });
    const [row] = await rowsOf(a.wid);
    assert.equal(row.action, AUDIT_ACTIONS.STUDENT_EDIT);
    assert.equal(row.target, student.student_id);
    assert.equal(row.actor_id, a.uid);
    assert.equal(row.workspace_id, a.wid);
    assert.ok(row.at && !Number.isNaN(Date.parse(row.at)));
    assert.equal(row.ip_hash, hashIp(ip));
    assert.match(row.ip_hash, /^[0-9a-f]{32}$/);
    assert.ok(!JSON.stringify(row).includes(ip), 'the raw IP is not stored');
  });

  it('records views, creates, counseling and class deletes, once per action and target in a request', async () => {
    const audit = { actor: a.uid, ip };
    await withService(a.wid, (api) => {
      api.getStudent(student.student_id);
      api.getStudent(student.student_id);
      api.getStudentOverview(student.student_id);
    }, audit);
    const made = await withService(a.wid, (api) => api.createStudent({ ...STUDENT, name: '또다른학생' }), audit);
    const note = await withService(a.wid, (api) => api.saveCounselingNote({
      student_id: student.student_id, kind: '학부모', counsel_date: '2026-09-14', content: COUNSEL
    }), audit);
    await withService(a.wid, (api) => api.getCounselingNotes(student.student_id), audit);
    await withService(a.wid, (api) => api.deleteCounselingNote(note.note_id), audit);
    const cls = await withService(a.wid, (api) => api.createClass({ class_name: '삭제할반' }), audit);
    await withService(a.wid, (api) => api.deleteClass(cls.class_id), audit);
    const all = await actions(a.wid);
    assert.deepEqual(all.slice(1), [
      `student.view:${student.student_id}`,
      `student.create:${made.student_id}`,
      `counseling.save:${student.student_id}`,
      `counseling.view:${student.student_id}`,
      `counseling.delete:${note.note_id}`,
      `class.delete:${cls.class_id}`
    ]);
  });

  it('leaves no row for a request that failed, and rolls back with the batch', async () => {
    const before = (await rowsOf(a.wid)).length;
    await assert.rejects(withService(a.wid, (api) => api.updateStudent({ ...STUDENT, student_id: 'STU_999999', name: 'x' }), { actor: a.uid }));
    await assert.rejects(withService(a.wid, (api) => {
      api.getStudent(student.student_id);
      throw new Error('실패');
    }, { actor: a.uid }));
    assert.equal((await rowsOf(a.wid)).length, before);
  });

  it('never stores names, phones, memos or counseling text', async () => {
    const text = JSON.stringify(await rowsOf(a.wid)) + fs.readFileSync(path.join(dataDir, 'dev-server', 'audit-logs.json'), 'utf8');
    for (const secret of [NAME, '또다른학생', PHONE, MEMO, COUNSEL, '삭제할반']) {
      assert.ok(!text.includes(secret), `audit data contains ${secret}`);
    }
    for (const row of await rowsOf(a.wid)) {
      assert.match(row.action, /^[a-z_]+(\.[a-z_]+)*$/);
      assert.match(row.target, /^[A-Za-z0-9_.:-]{0,64}$/);
    }
  });

  it('turns a target that is not id-shaped into an empty one', async () => {
    assert.equal(cleanTarget('STU_000001'), 'STU_000001');
    for (const bad of ['홍길동', '010-1111-2222 memo', 'a b', 'x'.repeat(65), { name: '홍길동' }, null, undefined]) {
      assert.equal(cleanTarget(bad), '', String(bad));
    }
    await recordAudit(b.wid, { actor: b.uid }, [{ action: AUDIT_ACTIONS.STUDENT_VIEW, target: '홍길동' }, { action: 'Not An Action', target: 'STU_1' }]);
    const rows = await rowsOf(b.wid);
    assert.equal(rows.length, 1, 'an unknown action name is dropped');
    assert.equal(rows[0].target, '');
    assert.deepEqual(auditRows(b.wid, { actor: 'not-a-uuid' }, [{ action: 'x.y', target: 'T1' }]).map((r) => r.actor_id), [null]);
  });

  it('keeps each workspace in its own log', async () => {
    const forB = await withService(b.wid, (api) => api.createStudent({ ...STUDENT, name: 'B학생' }), { actor: b.uid, ip });
    const rowsB = await rowsOf(b.wid);
    assert.ok(rowsB.every((r) => r.workspace_id === b.wid && r.actor_id === b.uid));
    assert.ok(rowsB.some((r) => r.target === forB.student_id));
    assert.ok((await rowsOf(a.wid)).every((r) => r.workspace_id === a.wid && r.actor_id === a.uid));
  });

  it('every audited function exists on the service', async () => {
    await withService(a.wid, (api) => {
      for (const name of AUDITED_CALL_NAMES) assert.equal(typeof api[name], 'function', name);
    });
  });
});

describe('audit rows for changes the assistant proposed', () => {
  const { APP_SESSION, propose, apply } = require('../lib/proposals.js');
  const { serviceRunner } = require('../lib/store.js');

  it('an approved proposal leaves the same rows as the same change made on the screen', async () => {
    const audit = { actor: a.uid, ip };
    const { cls, target } = await withService(a.wid, (api) => ({
      cls: api.createClass({ class_name: '제안으로지울반' }),
      target: api.createStudent({ ...STUDENT, name: '제안으로고칠학생' })
    }));
    const before = (await rowsOf(a.wid)).length;
    // Proposing only looks: nothing is changed yet, so no delete or edit is recorded.
    const turn = await propose(APP_SESSION, {
      message: '반 지우고 학생 메모 고쳐 줘',
      reply: '승인해 주세요',
      calls: [
        { tool: 'delete_class', args: { class_id: cls.class_id } },
        { tool: 'update_student', args: { student_id: target.student_id, memo: '제안으로 바꾼 메모' } }
      ]
    }, serviceRunner(a.wid, audit));
    const proposed = (await actions(a.wid)).slice(before);
    assert.ok(!proposed.some((r) => /^(class\.delete|student\.edit):/.test(r)), proposed.join(' '));

    const done = await apply(APP_SESSION, { proposal_id: turn.message.proposal.proposal_id }, serviceRunner(a.wid, audit));
    assert.equal(done.status, 'applied');
    const rows = (await rowsOf(a.wid)).slice(0, (await rowsOf(a.wid)).length - before);
    const applied = rows.map((r) => `${r.action}:${r.target}`);
    assert.ok(applied.includes(`class.delete:${cls.class_id}`), applied.join(' '));
    assert.ok(applied.includes(`student.edit:${target.student_id}`), applied.join(' '));
    assert.equal(applied.filter((r) => r === `class.delete:${cls.class_id}`).length, 1);
    assert.equal(applied.filter((r) => r === `student.edit:${target.student_id}`).length, 1);
    rows.forEach((r) => assert.equal(r.actor_id, a.uid));
    assert.ok(!JSON.stringify(rows).includes('제안으로'));
  });

  it('a proposal that fails part way leaves no row: what it had already done is undone with it', async () => {
    const audit = { actor: a.uid, ip };
    const { cls, target } = await withService(a.wid, (api) => ({
      cls: api.createClass({ class_name: '이미지운반' }),
      target: api.createStudent({ ...STUDENT, name: '되돌아갈학생' })
    }));
    const turn = await propose(APP_SESSION, {
      message: '학생 고치고 반 지워 줘',
      reply: '승인해 주세요',
      calls: [
        { tool: 'update_student', args: { student_id: target.student_id, memo: '남으면 안 되는 메모' } },
        { tool: 'delete_class', args: { class_id: cls.class_id } }
      ]
    }, serviceRunner(a.wid, audit));
    // The class goes away meanwhile, so the second change fails after the first one ran.
    await withService(a.wid, (api) => api.deleteClass(cls.class_id));
    const before = (await rowsOf(a.wid)).length;
    await assert.rejects(apply(APP_SESSION, { proposal_id: turn.message.proposal.proposal_id }, serviceRunner(a.wid, audit)));
    const added = (await rowsOf(a.wid)).slice(0, (await rowsOf(a.wid)).length - before).map((r) => `${r.action}:${r.target}`);
    assert.ok(!added.includes(`student.edit:${target.student_id}`), added.join(' '));
    assert.notEqual((await withService(a.wid, (api) => api.getStudent(target.student_id))).memo, '남으면 안 되는 메모');
  });

  it('approving through the route records the request IP like any other change', async () => {
    const { POST } = await import('../app/api/agent/apply/route.js');
    signIn(a);
    const target = await withService(a.wid, (api) => api.createStudent({ ...STUDENT, name: '경로로승인할학생' }));
    const turn = await propose(APP_SESSION, {
      message: '메모 고쳐 줘', reply: '승인해 주세요', calls: [{ tool: 'update_student', args: { student_id: target.student_id, memo: '경로 승인' } }]
    }, serviceRunner(a.wid));
    const res = await POST(post('/api/agent/apply', { proposal_id: turn.message.proposal.proposal_id }));
    assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
    const row = (await rowsOf(a.wid)).find((r) => r.action === 'student.edit' && r.target === target.student_id);
    assert.ok(row, 'the approved edit is recorded');
    assert.equal(row.actor_id, a.uid);
    assert.equal(row.ip_hash, hashIp(ip));
  });

  it('a student\'s lessons, homework, grades or attendance asked for alone is a view of that student', async () => {
    const audit = { actor: a.uid, ip };
    for (const call of [
      (api) => api.getStudentLessons(student.student_id, '2026-09-01', '2026-09-30'),
      (api) => api.getStudentHomework(student.student_id, { start: '2026-09-01', end: '2026-09-30' }),
      (api) => api.getStudentGrades(student.student_id, { start: '2026-09-01', end: '2026-09-30' }),
      (api) => api.getStudentAttendanceMonth(student.student_id, '2026-09')
    ]) {
      const before = (await rowsOf(a.wid)).length;
      await withService(a.wid, call, audit);
      const rows = await rowsOf(a.wid);
      assert.equal(rows.length, before + 1);
      assert.equal(`${rows[0].action}:${rows[0].target}`, `student.view:${student.student_id}`);
    }
  });
});

describe('audit rows for owner-only workspace changes', () => {
  it('a settings save and a connector disconnect are recorded, without what was typed', async () => {
    signIn(a);
    const before = (await rowsOf(a.wid)).length;
    assert.equal((await callApi('saveSettings', { academy_name: '기록에남으면안되는학원명' })).status, 200);
    assert.equal((await callApi('disconnectAllMcpConnections')).status, 200);
    // Asking to cut a connection that is not there changes nothing, so it records nothing.
    assert.equal((await callApi('revokeMcpConnection', 'no-such-grant')).status, 200);
    // Cutting one connection records which one, and two in one batch are two rows.
    const far = Date.now() + 3600e3;
    await withService(a.wid, (api) => ['grant-one', 'grant-two', 'grant-three'].forEach((id) => api.saveOAuthGrant({ grant_id: id, client_name: 'Claude', exp_ms: far }, Date.now())));
    assert.deepEqual((await callApi('revokeMcpConnection', 'grant-one')).body, { ok: true, data: true });
    assert.equal((await callApi('apiBatch', [{ name: 'revokeMcpConnection', args: ['grant-two'] }, { name: 'revokeMcpConnection', args: ['grant-three'] }])).status, 200);
    const rows = (await rowsOf(a.wid)).slice(0, (await rowsOf(a.wid)).length - before).reverse();
    assert.deepEqual(rows.map((r) => `${r.action}:${r.target}`), [
      'settings.save:', 'connector.disconnect:', 'connector.disconnect:grant-one', 'connector.disconnect:grant-two', 'connector.disconnect:grant-three'
    ]);
    rows.forEach((r) => assert.equal(r.actor_id, a.uid));
    assert.ok(!JSON.stringify(rows).includes('기록에남으면'));
  });

  it('a settings read is not recorded', async () => {
    signIn(a);
    const before = (await rowsOf(a.wid)).length;
    assert.equal((await callApi('getSettings')).status, 200);
    assert.equal((await rowsOf(a.wid)).length, before);
  });
});

describe('audit rows from routes', () => {
  it('/api/[name] records the signed-in user and request IP', async () => {
    signIn(a);
    const out = await callApi('updateStudent', { ...STUDENT, student_id: student.student_id, name: NAME, grade: '중2' });
    assert.equal(out.body.ok, true);
    const [row] = await rowsOf(a.wid);
    assert.equal(row.action, 'student.edit');
    assert.equal(row.actor_id, a.uid);
    assert.equal(row.ip_hash, hashIp(ip));
  });

  it('a PDF export is recorded as report.export_pdf with the student id only', async () => {
    const { POST } = await import('../app/api/monthly-report/pdf/route.js');
    signIn(a);
    const res = await POST(post('/api/monthly-report/pdf', { student_id: student.student_id, year: 2026, month: 9, report_text: '본문' }));
    assert.equal(res.headers.get('Content-Type'), 'application/pdf');
    const found = (await rowsOf(a.wid)).find((r) => r.action === 'report.export_pdf');
    assert.equal(found.target, student.student_id);
    assert.ok(!JSON.stringify(found).includes(NAME));
  });

  it('an AI class-plan send is not recorded when the model was not used or the call failed', async () => {
    const { POST } = await import('../app/api/generateClassPlanAi/route.js');
    signIn(b);
    // Unknown class fails before any send; must not leave a premature AI send row.
    await POST(post('/api/generateClassPlanAi', { class_id: 'CLS_000404', month: '2026-09' }));
    assert.ok(!(await rowsOf(b.wid)).some((r) => r.action === 'ai.send.class_plan'));
  });

  it('an AI class-plan send is recorded once the data went out, even when the reply was no use', async () => {
    const { POST } = await import('../app/api/generateClassPlanAi/route.js');
    signIn(b);
    const cls = await withService(b.wid, (api) => api.createClass({
      class_name: '계획반', grade: '중2', status: '운영', weekday: '월/수', start_time: '18:00', end_time: '20:00',
      curriculum: [{ title: '삼각형', sessions: 4 }]
    }));
    // Next month: every class day of it can still be planned, whatever day the test runs on.
    const now = new Date(Date.now() + 9 * 3600e3);
    const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString().slice(0, 7);
    const sends = async () => (await rowsOf(b.wid)).filter((r) => r.action === 'ai.send.class_plan' && r.target === cls.class_id).length;
    const realFetch = global.fetch;
    process.env.AI_API_KEY = 'test-key';
    try {
      // The AI answers with an error: the split is drafted instead, but the class data did go out.
      let calls = 0;
      global.fetch = async () => { calls += 1; return { ok: false, status: 401, json: async () => ({}) }; };
      const res = await (await POST(post('/api/generateClassPlanAi', { class_id: cls.class_id, month }))).json();
      assert.equal(res.ok, true, res.error);
      assert.equal(res.data.draft.mode, 'split');
      assert.ok(calls >= 1);
      assert.equal(await sends(), 1);
    } finally {
      global.fetch = realFetch;
      delete process.env.AI_API_KEY;
    }
  });

  it('hashIp skips hashing when AUTH_SECRET is unset', () => {
    const prev = process.env.AUTH_SECRET;
    try {
      delete process.env.AUTH_SECRET;
      assert.equal(hashIp(ip), '');
    } finally {
      process.env.AUTH_SECRET = prev;
    }
    assert.equal(hashIp(ip).length, 32);
  });

  it('admin account actions are recorded through adminRoute', async () => {
    const handler = adminRoute(async ({ audit }) => {
      audit(AUDIT_ACTIONS.ADMIN_USER_DISABLE, a.uid);
      audit(AUDIT_ACTIONS.ADMIN_INVITE, '');
      return { done: true };
    }, async () => ({ ...admin, role: 'admin' }));
    const res = await handler(post('/api/admin/x', {}));
    assert.equal(res.status, 200);
    const rows = (await rowsOf(admin.wid)).filter((r) => r.action.startsWith('admin.'));
    assert.deepEqual(rows.map((r) => r.action).sort(), ['admin.invite', 'admin.user_disable']);
    assert.ok(rows.every((r) => r.actor_id === admin.uid));
    assert.equal(rows.find((r) => r.action === 'admin.user_disable').target, a.uid);

    const failing = adminRoute(async ({ audit }) => {
      audit(AUDIT_ACTIONS.ADMIN_USER_RESET, a.uid);
      throw Object.assign(new Error('실패'), { expose: true });
    }, async () => ({ ...admin, role: 'admin' }));
    assert.equal((await failing(post('/api/admin/x', {}))).status, 400);
    assert.ok(!(await rowsOf(admin.wid)).some((r) => r.action === 'admin.user_reset'), 'a failed admin action leaves no row');
  });

  it("an admin turning off another user's 2FA is recorded with the user id only", async () => {
    const { POST } = await import('../app/api/admin/users/[id]/two-factor/route.js');
    const reset = (id) => POST(post(`/api/admin/users/${id}/two-factor`, {}), { params: Promise.resolve({ id }) });
    signIn(admin);
    const res = await reset(a.uid);
    assert.equal(res.status, 200);
    const found = (await rowsOf(admin.wid)).filter((r) => r.action === AUDIT_ACTIONS.ADMIN_USER_TWO_FACTOR_RESET);
    assert.equal(found.length, 1);
    assert.equal(found[0].action, 'admin.user_two_factor_reset');
    assert.equal(found[0].target, a.uid);
    assert.equal(found[0].actor_id, admin.uid);
    assert.equal(found[0].ip_hash, hashIp(ip));
    assert.ok(!JSON.stringify(found[0]).includes('a@test.local'), 'no email in the row');

    assert.equal((await reset(admin.uid)).status, 400, 'own 2FA is turned off in settings, not here');
    assert.equal((await rowsOf(admin.wid)).filter((r) => r.action === AUDIT_ACTIONS.ADMIN_USER_TWO_FACTOR_RESET).length, 1, 'a refused reset leaves no row');
  });
});
