'use strict';

// docs/adr/0003-workspace-roles.md: a workspace member does the daily work; erasing a student,
// saving settings and cutting the Claude connector off are the owner's.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Workspace data and accounts live under dev-server/ with the file store: keep them in a temp folder.
// Must run before lib/store.js is loaded.
const originalCwd = process.cwd();
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lms-owner-only-'));
process.chdir(dataDir);
process.env.LMS_STORE = 'file';
process.env.AUTH_SECRET = 'test-secret';
process.env.NODE_ENV = 'test';

const stubs = require('./next-stubs.js');
stubs.install();

const LMS = require('../src/01_Service.js');
const domains = require('../src/service-domains.js');
const { withService } = require('../lib/store.js');
const { bootstrapAdmin, createInvite, acceptInvite } = require('../lib/accounts.js');
const { SESSION_COOKIE } = require('../lib/auth.js');
const { sign } = require('../lib/signing.js');
const { createMemoryStore, seedDemo } = require('./memory-store.js');

after(() => {
  process.chdir(originalCwd);
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const ROOT = path.join(__dirname, '..');
const ORIGIN = 'https://lms.test';
const OWNER_ONLY = domains.ownerOnlyApiNames();
const sessionOf = ({ user, workspaceId }) => ({ uid: user.id, wid: workspaceId, ver: user.session_version, email: user.email });

function signIn(session) {
  stubs.jar.clear();
  stubs.jar.set(SESSION_COOKIE, sign({ uid: session.uid, wid: session.wid, ver: session.ver, at: Date.now() }, 'session'));
}

const dispatcherP = import('../app/api/[name]/route.js');

/** POST /api/<name> with args, as whoever signIn() set. Returns { status, body }. */
async function callApi(name, ...args) {
  const { POST } = await dispatcherP;
  const req = new Request(`${ORIGIN}/api/${name}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
    body: JSON.stringify({ args })
  });
  const res = await POST(req, { params: Promise.resolve({ name }) });
  return { status: res.status, body: await res.json() };
}

let owner;
let member;
let student;
let grantId;

const snapshot = () => withService(owner.wid, (api) => JSON.stringify({
  students: api.getStudents().map((s) => s.student_id),
  settings: api.getSettings(),
  connections: api.listMcpConnections()
}));

before(async () => {
  owner = sessionOf(await bootstrapAdmin({ email: 'owner@test.local', password: 'owner-pass-1' }));
  const { token } = await createInvite({ email: 'member@test.local', workspaceId: owner.wid });
  member = sessionOf(await acceptInvite(token, { password: 'member-pass-1' }));
  assert.equal(member.wid, owner.wid);
  ({ student, grantId } = await withService(owner.wid, (api) => {
    const s = api.createStudent({ name: '파기대상', grade: '중2', parent_phone: '010-0000-0000', enrollment_date: '2026-03-01', status: '재원' });
    api.saveOAuthGrant({ grant_id: 'grant-1', client_name: 'Claude', exp_ms: Date.now() + 3600000 }, Date.now());
    return { student: s, grantId: 'grant-1' };
  }));
});

// One real call per owner-only name: a change is visible in snapshot() if it ran.
const CALLS = () => ({
  purgeStudent: [{ student_id: student.student_id, confirm_name: student.name }],
  saveSettings: [{ academy_name: '구성원이 바꾼 이름' }],
  revokeMcpConnection: [grantId],
  disconnectAllMcpConnections: []
});

describe('owner-only service functions', () => {
  it('are public names, each with a call in this test', () => {
    assert.deepEqual(Object.keys(CALLS()).sort(), OWNER_ONLY.slice().sort());
    const publicNames = new Set(domains.publicApiNames());
    OWNER_ONLY.forEach((n) => assert.ok(publicNames.has(n), n));
  });

  it('refuse a member with 403 and change nothing, called alone or inside apiBatch', async () => {
    signIn(member);
    const before = await snapshot();
    for (const [name, args] of Object.entries(CALLS())) {
      const alone = await callApi(name, ...args);
      assert.equal(alone.status, 403, name);
      assert.deepEqual(alone.body, { ok: false, error: '작업공간 소유자만 사용할 수 있습니다.', code: 'OWNER_ONLY' }, name);
      const batched = await callApi('apiBatch', [{ name: 'getStudentList', args: [{}] }, { name, args }]);
      assert.equal(batched.status, 403, name + ' in apiBatch');
      assert.equal(batched.body.code, 'OWNER_ONLY', name + ' in apiBatch');
    }
    // A name that is not a plain string never matches the owner list, and is never run either.
    for (const odd of [['saveSettings'], { toString: 'saveSettings' }, 'saveSettings ', 'SaveSettings']) {
      const res = await callApi('apiBatch', [{ name: odd, args: [{ academy_name: '구성원이 바꾼 이름' }] }]);
      assert.equal(res.body.ok, false, JSON.stringify(odd));
      assert.equal(res.body.error, '알 수 없는 API입니다.', JSON.stringify(odd));
    }
    assert.equal(await snapshot(), before);
  });

  it('leave the rest of the app open to a member', async () => {
    signIn(member);
    const list = await callApi('getStudentList', {});
    assert.equal(list.status, 200);
    assert.ok(list.body.data.some((s) => s.student_id === student.student_id));
    const made = await callApi('createStudent', { name: '구성원이 등록', grade: '중1', parent_phone: '010-1111-1111', enrollment_date: '2026-03-01', status: '재원' });
    assert.equal(made.body.ok, true, JSON.stringify(made.body));
    const batch = await callApi('apiBatch', [{ name: 'getStudentList', args: [{}] }, { name: 'listMcpConnections', args: [] }]);
    assert.equal(batch.body.ok, true);
    assert.equal(batch.body.data[1].length, 1);
  });

  it('run for the owner', async () => {
    signIn(owner);
    const saved = await callApi('saveSettings', { academy_name: '소유자가 바꾼 이름' });
    assert.equal(saved.body.data.academy_name, '소유자가 바꾼 이름');
    assert.equal((await callApi('revokeMcpConnection', grantId)).body.data, true);
    assert.deepEqual((await callApi('disconnectAllMcpConnections')).body.data, { mcp_token_version: '1' });
    assert.equal((await callApi('purgeStudent', { student_id: student.student_id, confirm_name: student.name })).body.ok, true);
    assert.ok(!(await withService(owner.wid, (api) => api.getStudents())).some((s) => s.student_id === student.student_id));
  });

  it('cannot be reached through an AI proposal: no agent action or connector tool calls them', () => {
    // Everything the assistant and the connector can run a tool through. (src/07_Agent.js is left out:
    // it defines revokeMcpConnection itself, and the registry files below are what tools are made of.)
    const files = ['src/08_AgentActions.js', 'lib/agent.js', 'lib/agent-tools.js', 'lib/ai-propose.js', 'lib/mcp-server.js', 'lib/proposals.js']
      .map((rel) => path.join(ROOT, rel));
    ['src/agent-actions', 'lib/mcp-tools'].forEach((dir) => {
      fs.readdirSync(path.join(ROOT, dir)).forEach((f) => files.push(path.join(ROOT, dir, f)));
    });
    assert.ok(files.length > 5);
    files.forEach((file) => {
      const src = fs.readFileSync(file, 'utf8');
      OWNER_ONLY.forEach((n) => assert.ok(!new RegExp('\\b' + n + '\\b').test(src), `${path.basename(file)} mentions ${n}`));
    });
  });
});

describe('saveSettings', () => {
  it('saves only the keys the settings screen owns and ignores the rest', () => {
    const store = createMemoryStore();
    const api = LMS.createService(store);
    seedDemo(api);
    const out = api.saveSettings({
      academy_name: '새 학원',
      mcp_token_version: '99',
      real_name_ai_at: '2020-01-01T00:00:00',
      allowed_emails: 'x@y.z',
      made_up_key: 'v'
    });
    assert.equal(out.academy_name, '새 학원');
    const stored = LMS.createService(store).getSettings();
    assert.equal(stored.academy_name, '새 학원');
    assert.ok(stored.mcp_token_version === undefined || stored.mcp_token_version === '', 'mcp_token_version');
    assert.equal(stored.real_name_ai_at, '');
    assert.equal(stored.allowed_emails, '');
    assert.equal('made_up_key' in stored, false);
    assert.deepEqual(LMS.EDITABLE_SETTINGS.filter((k) => !(k in LMS.DEFAULT_SETTINGS)), []);
  });

  it('disconnectAllMcpConnections counts on the server from whatever is stored', () => {
    const store = createMemoryStore();
    const api = LMS.createService(store);
    assert.deepEqual(api.disconnectAllMcpConnections(), { mcp_token_version: '1' });
    assert.deepEqual(LMS.createService(store).disconnectAllMcpConnections(), { mcp_token_version: '2' });
    store.writeTable('Settings', LMS.settingsToRows({ ...LMS.createService(store).getSettings(), mcp_token_version: 'broken' }));
    assert.deepEqual(LMS.createService(store).disconnectAllMcpConnections(), { mcp_token_version: '1' });
    assert.equal(LMS.createService(store).getSettings().academy_name, LMS.DEFAULT_SETTINGS.academy_name);
  });
});
