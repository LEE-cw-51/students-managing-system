'use strict';

// Tenant isolation: a teacher in workspace A holding ids that exist only in workspace B (student, class,
// counseling note, task, AI conversation, proposal, Claude grant, audit row) can neither read nor change
// them through any entry point: /api/[name], purge, export, audit log reads, agent approval, the AI
// assistant (and its alias book), the Claude connector, admin routes and workspace deletion.
// Runs on the dev file store (no Postgres).
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Must run before lib/store.js is loaded.
const originalCwd = process.cwd();
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lms-tenant-'));
process.chdir(dataDir);
process.env.LMS_STORE = 'file';
process.env.AUTH_SECRET = 'test-secret';
process.env.NODE_ENV = 'test';
delete process.env.AI_API_KEY;
delete process.env.ANTHROPIC_API_KEY;

const stubs = require('./next-stubs.js');
stubs.install();

const { withService, listAuditLogs } = require('../lib/store.js');
const { bootstrapAdmin, createInvite, acceptInvite, workspacesOf } = require('../lib/accounts.js');
const { SESSION_COOKIE, serviceFor } = require('../lib/auth.js');
const { sign, unsign } = require('../lib/signing.js');
const { APP_SESSION, apply, reject } = require('../lib/proposals.js');
const { PUBLIC_API } = require('../lib/public-api.js');
const { runAgentTurn } = require('../lib/agent.js');
const { createAliasBook } = require('../lib/ai-alias.js');
const {
  registerClient, validateAuthorizeParams, issueAuthorizationCode, exchangeToken, verifyAccessToken, pkceChallenge
} = require('../lib/oauth.js');
const {
  WORKSPACE_DELETE_PHRASE, buildExport, deleteWorkspace, exportWorkspace, workspaceRoleOf
} = require('../lib/workspace-data.js');

after(() => {
  process.chdir(originalCwd);
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const ORIGIN = 'https://lms.test';
const STUDENT = { grade: '중2', parent_phone: '010-0000-0000', enrollment_date: '2026-03-01', status: '재원' };
const B_NAMES = ['비밀일호', '비밀이호', '비밀삼호'];
const B_SECRETS = [...B_NAMES, '비밀상담원문', 'B비밀반', 'B비밀할일', 'B비밀대화'];
const sessionOf = ({ user, workspaceId }) => ({ uid: user.id, wid: workspaceId, ver: user.session_version, email: user.email, role: user.role });
const accountsFile = () => path.join(dataDir, 'dev-server', 'accounts.json');

function post(url, body) {
  return new Request(ORIGIN + url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, 'x-forwarded-for': '203.0.113.7' },
    body: JSON.stringify(body)
  });
}

function signIn(session, extra = {}) {
  stubs.jar.clear();
  if (session) stubs.jar.set(SESSION_COOKIE, sign({ uid: session.uid, wid: session.wid, ver: session.ver, at: Date.now(), ...extra }, 'session'));
}

const dispatcherP = import('../app/api/[name]/route.js');
async function callApi(name, ...args) {
  const { POST } = await dispatcherP;
  const res = await POST(post(`/api/${name}`, { args }), { params: Promise.resolve({ name }) });
  return { status: res.status, body: await res.json() };
}

const leaks = (value) => {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return B_SECRETS.filter((s) => text.includes(s));
};

/** Every table of a workspace, as stored: what "B is untouched" compares. */
const snapshot = async (wid) => JSON.stringify((await buildExport(wid, { format: 'json' }).then((f) => JSON.parse(f.body))).tables);

let admin;
let a;
let b;
let bMember;
let bInviteToken;
let aStudent;
let B;

const make = async (email, opts = {}) => sessionOf(await acceptInvite((await createInvite({ email, ...opts })).token, { password: 'teacher-pass-1' }));

before(async () => {
  admin = sessionOf(await bootstrapAdmin({ email: 'admin@test.local', password: 'admin-pass-1' }));
  a = await make('a@test.local');
  b = await make('b@test.local');
  bMember = await make('b-member@test.local', { workspaceId: b.wid });
  ({ token: bInviteToken } = await createInvite({ email: 'b-pending@test.local', workspaceId: b.wid }));

  // A has one student and nothing else, so B's second and third students, its class, note, task,
  // conversation and proposal have ids that exist in no other workspace.
  aStudent = await withService(a.wid, (api) => api.createStudent({ ...STUDENT, name: '에이학생' }));
  B = await withService(b.wid, (api) => {
    const cls = api.createClass({ class_name: 'B비밀반' });
    const students = B_NAMES.map((name) => api.createStudent({ ...STUDENT, name, class_id: cls.class_id }));
    const note = api.saveCounselingNote({ student_id: students[1].student_id, kind: '학부모', counsel_date: '2026-09-14', content: '비밀상담원문' });
    const task = api.saveTask({ due_date: '2026-09-20', kind: 'admin', title: 'B비밀할일', student_id: students[1].student_id });
    const turn = api.saveAgentTurn({
      message: 'B비밀대화 할 일 추가',
      reply: '승인해 주세요',
      client_turn_id: 'turn-b-1',
      calls: [{ tool: 'create_task', args: { due_date: '2026-09-21', kind: 'admin', title: 'B비밀할일 둘' } }]
    });
    return {
      cls,
      students,
      shared: students[0],
      only: students[1],
      note,
      task,
      conversationId: turn.conversation_id,
      proposalId: turn.message.proposal.proposal_id
    };
  });
  assert.equal(B.shared.student_id, aStudent.student_id, 'the first id exists in both workspaces');
  // B's own audit rows, so A has row ids to look for.
  await withService(b.wid, (api) => api.getStudent(B.only.student_id), { actor: b.uid, ip: '203.0.113.8' });
});

describe('/api/[name]: ids from B are not found in A', () => {
  let bBefore;
  before(async () => {
    bBefore = await snapshot(b.wid);
    signIn(a);
  });

  const refused = async (name, ...args) => {
    const out = await callApi(name, ...args);
    assert.equal(out.status === 200 && out.body.ok === true, false, `${name} must not succeed: ${JSON.stringify(out.body)}`);
    assert.deepEqual(leaks(out.body), [], `${name} leaked B data`);
    return out;
  };

  it('student reads', async () => {
    const sid = B.only.student_id;
    for (const name of ['getStudent', 'getStudentOverview', 'getStudentReports', 'getCounselingNotes', 'getStudentLessons', 'getStudentHomework', 'getStudentGrades']) {
      await refused(name, sid);
    }
    await refused('listCounselingNotes', { student_id: sid });
    assert.deepEqual((await callApi('getStudentList', {})).body.data.map((s) => s.name), ['에이학생']);
    assert.deepEqual(leaks((await callApi('getShellBootstrap')).body), []);
  });

  it('student updates, status changes and purge', async () => {
    const sid = B.only.student_id;
    await refused('updateStudent', { ...STUDENT, student_id: sid, name: '바꿈' });
    await refused('setStudentsStatus', { student_ids: [sid], status: '퇴원' });
    await refused('purgeStudent', { student_id: sid, confirm_name: B.only.name });
    // The shared id is A's own student: B's name does not confirm it, and B's student is untouched.
    await refused('purgeStudent', { student_id: B.shared.student_id, confirm_name: B.shared.name });
    assert.equal((await callApi('getStudent', aStudent.student_id)).body.data.name, '에이학생');
  });

  it('class reads and changes', async () => {
    const cid = B.cls.class_id;
    for (const name of ['getClass', 'getClassMembers', 'getClassOverview']) await refused(name, cid);
    await refused('updateClass', { class_id: cid, class_name: '해킹반' });
    await refused('deleteClass', cid);
    assert.deepEqual((await callApi('getClassList', {})).body.data, []);
  });

  it('counseling notes and tasks', async () => {
    await refused('saveCounselingNote', { note_id: B.note.note_id, student_id: aStudent.student_id, kind: '학부모', counsel_date: '2026-09-14', content: '덮어쓰기' });
    await refused('saveCounselingNote', { note_id: B.note.note_id, student_id: B.only.student_id, kind: '학부모', counsel_date: '2026-09-14', content: '덮어쓰기' });
    await refused('deleteCounselingNote', B.note.note_id);
    await refused('updateTaskStatus', B.task.task_id, '완료');
    await refused('deleteTask', B.task.task_id);
    await refused('saveTask', { task_id: B.task.task_id, due_date: '2026-09-20', kind: 'admin', title: '덮어쓰기' });
  });

  it('AI conversations and proposals', async () => {
    await refused('getAgentConversation', B.conversationId);
    assert.deepEqual((await callApi('listAgentConversations')).body.data, []);
    assert.equal((await callApi('findAgentTurn', 'turn-b-1')).body.data, null);
    assert.deepEqual((await callApi('listPendingProposals')).body.data, []);
  });

  it('a batch mixing A and B ids fails whole and leaves both workspaces as they were', async () => {
    const aBefore = await snapshot(a.wid);
    // createStudent would take the next student id in A, so the B id used here is a class id A never has.
    await refused('apiBatch', [
      { name: 'createStudent', args: [{ ...STUDENT, name: '끼어들기' }] },
      { name: 'getClass', args: [B.cls.class_id] }
    ]);
    assert.equal(await snapshot(a.wid), aBefore);
  });

  it('a cookie naming B for an A user is refused outright', async () => {
    signIn(a, { wid: b.wid });
    assert.equal((await callApi('getStudentList', {})).status, 401);
    signIn(a);
  });

  it('leaves every B table exactly as it was', async () => {
    assert.equal(await snapshot(b.wid), bBefore);
  });
});

describe('audit logs are read per workspace only', () => {
  it('there is no browser API that reads audit rows', () => {
    assert.deepEqual([...PUBLIC_API].filter((n) => /audit/i.test(n)), []);
  });

  it("A's log holds none of B's rows and none of A's failed attempts on B ids", async () => {
    const bRows = await listAuditLogs(b.wid);
    assert.ok(bRows.length > 0, 'B has audit rows');
    const bIds = new Set(bRows.map((r) => r.id));
    const aRows = await listAuditLogs(a.wid);
    assert.ok(aRows.every((r) => r.workspace_id === a.wid && !bIds.has(r.id)));
    assert.ok(aRows.every((r) => r.actor_id === a.uid), 'only A acted in A');
    assert.ok(!aRows.some((r) => [B.only.student_id, B.note.note_id, B.task.task_id, B.cls.class_id].includes(r.target)),
      'refused calls on B ids leave no row');
    assert.ok(bRows.every((r) => r.workspace_id === b.wid && r.actor_id !== a.uid), 'nothing A did is logged in B');
  });

  it('the workspace id is required: no "all workspaces" read', async () => {
    for (const wid of [undefined, null, '', '*']) await assert.rejects(listAuditLogs(wid), /작업공간/);
  });
});

describe('export is the caller workspace only', () => {
  it('an owner of A gets only A rows, and cannot export B by naming it', async () => {
    const file = await exportWorkspace(a, { actor: a.uid }, { format: 'json' });
    assert.equal(JSON.parse(file.body).workspace_id, a.wid);
    assert.deepEqual(leaks(file.body), []);
    for (const table of ['students', 'classes', 'class_members', 'lessons', 'counseling_notes']) {
      assert.deepEqual(leaks((await exportWorkspace(a, { actor: a.uid }, { format: 'csv', table })).body), [], table);
    }
    await assert.rejects(exportWorkspace({ ...a, wid: b.wid }, { actor: a.uid }, { format: 'json' }), (e) => e.status === 403);
    await assert.rejects(exportWorkspace(bMember, { actor: bMember.uid }, { format: 'json' }), (e) => e.status === 403, 'a B member is not the owner');
  });

  it('the export route ignores a workspace id in the body', async () => {
    const { POST } = await import('../app/api/workspace/export/route.js');
    signIn(a);
    const res = await POST(post('/api/workspace/export', { format: 'json', workspace_id: b.wid, wid: b.wid }));
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.equal(JSON.parse(text).workspace_id, a.wid);
    assert.deepEqual(leaks(text), []);
    signIn(a, { wid: b.wid });
    assert.equal((await POST(post('/api/workspace/export', { format: 'json' }))).status, 401);
  });
});

describe('agent approval: B proposals cannot be applied or rejected from A', () => {
  it('through the proposals module and both routes, single and batch', async () => {
    const pending = () => withService(b.wid, (api) => api.getAgentProposalOrder([B.proposalId]).map((p) => p.status));
    const runA = serviceFor(a);
    await assert.rejects(apply(APP_SESSION, { proposal_id: B.proposalId }, runA));
    await assert.rejects(apply(APP_SESSION, { proposal_id: B.proposalId, selected: [0], overrides: { 0: { due_date: '2026-09-22', kind: 'admin', title: 'x' } } }, runA));
    await assert.rejects(reject(APP_SESSION, { proposal_id: B.proposalId }, runA));
    assert.equal((await reject(APP_SESSION, { proposal_ids: [B.proposalId] }, runA)).results[0].status, '');

    const applyRoute = (await import('../app/api/agent/apply/route.js')).POST;
    const rejectRoute = (await import('../app/api/agent/reject/route.js')).POST;
    signIn(a);
    assert.equal((await (await rejectRoute(post('/api/agent/reject', { proposal_id: B.proposalId }))).json()).ok, false);
    assert.equal((await (await applyRoute(post('/api/agent/apply', { proposal_id: B.proposalId, selected: [0] }))).json()).ok, false);
    assert.deepEqual(await pending(), ['pending']);
    assert.deepEqual(await withService(b.wid, (api) => api.listPendingProposals().map((p) => p.proposal_id)), [B.proposalId]);
  });
});

/** Fake model: each send gets the next scripted reply; records the turn and the tool results it was given. */
function scriptedProvider(script) {
  const turns = [];
  const results = [];
  let i = 0;
  const provider = (turn) => {
    turns.push(turn);
    return {
      async send() {
        const entry = script[i++];
        if (!entry) throw new Error('unexpected extra AI call');
        return { text: '', toolCalls: [], model: 'fake', ...entry };
      },
      addToolResults(batch) {
        results.push(batch);
      }
    };
  };
  return { provider, turns, results };
}

describe('AI assistant and alias book stay in the caller workspace', () => {
  it('a B conversation id cannot be continued from A, and nothing is sent to the model', async () => {
    const ai = scriptedProvider([{ text: '네' }]);
    const before = await withService(b.wid, (api) => JSON.stringify(api.getAgentConversation(B.conversationId)));
    await assert.rejects(runAgentTurn({ conversationId: B.conversationId, message: '이어서' }, serviceFor(a), { provider: ai.provider, rateLimit: 0 }));
    assert.equal(ai.turns.length, 0, 'the model never saw the B history');
    assert.equal(await withService(b.wid, (api) => JSON.stringify(api.getAgentConversation(B.conversationId))), before);
  });

  it("A's alias book knows only A's students: tool results, aliases and dealiasing never reach B names", async () => {
    const ai = scriptedProvider([
      { toolCalls: [{ id: 'c1', name: 'search_students', args: { query: '비밀' } }, { id: 'c2', name: 'get_student_profile', args: { student_id: B.only.student_id } }] },
      { text: 'S1 학생이 있고 S2, S3 는 없습니다.' }
    ]);
    const out = await runAgentTurn({ message: '비밀 학생 찾아줘' }, serviceFor(a), { provider: ai.provider, rateLimit: 0 });
    assert.deepEqual(leaks(JSON.stringify(ai.turns) + JSON.stringify(ai.results)), [], 'the model saw nothing from B');
    assert.equal(ai.results[0][1].isError, true, 'the B student id is not found in A');
    assert.equal(out.message.content, '에이학생 학생이 있고 S2, S3 는 없습니다.', 'S2/S3 do not turn into B names');
    assert.deepEqual(leaks(await withService(a.wid, (api) => api.listAgentConversations())), []);

    const bookA = await withService(a.wid, (api) => createAliasBook(api.getStudents()));
    assert.equal(bookA.refOf(B.only.student_id), '');
    assert.equal(bookA.dealias('S2 S3'), 'S2 S3');
    assert.equal(bookA.alias(B.only.name), B.only.name, 'B names are not in the A book');
  });
});

describe('Claude connector (MCP) uses the grant workspace only', () => {
  const routeP = import('../app/api/mcp/route.js');
  const RU = 'https://claude.ai/api/mcp/auth_callback';

  async function accessToken(session) {
    const { client } = registerClient({ redirect_uris: [RU] });
    const verifier = 'v'.repeat(43);
    const params = validateAuthorizeParams({
      client_id: client.client_id, redirect_uri: RU, response_type: 'code',
      code_challenge: pkceChallenge(verifier), code_challenge_method: 'S256'
    });
    const code = await issueAuthorizationCode(params, session);
    const { tokens } = await exchangeToken({ grant_type: 'authorization_code', code, code_verifier: verifier, client_id: client.client_id, redirect_uri: RU });
    return tokens.access_token;
  }

  const rpc = (token, name, args) => new Request(ORIGIN + '/api/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })
  });

  let aToken;
  let bToken;
  before(async () => {
    await withService(a.wid, (api) => api.saveSettings({ mcp_write_mode: 'proposal' }));
    aToken = await accessToken(a);
    bToken = await accessToken(b);
  });

  it('an A token reads and proposes only in A', async () => {
    const { POST } = await routeP;
    const bBefore = await snapshot(b.wid);
    const call = async (name, args) => (await (await POST(rpc(aToken, name, args))).json()).result;
    const search = await call('search_students', { query: '비밀' });
    assert.deepEqual(JSON.parse(search.content[0].text).students, []);
    for (const [name, args] of [
      ['get_student_profile', { student_id: B.only.student_id }],
      ['get_counseling_notes', { student_id: B.only.student_id }],
      ['get_class_members', { class_id: B.cls.class_id }],
      ['create_task', { due_date: '2026-09-20', kind: 'admin', title: 'x', student_id: B.only.student_id }]
    ]) {
      const res = await call(name, args);
      assert.equal(res.isError, true, `${name}: ${res.content[0].text}`);
      assert.deepEqual(leaks(res), [], name);
    }
    assert.deepEqual(leaks(await call('list_classes', {})), []);
    assert.equal(await snapshot(b.wid), bBefore);
    assert.ok((await listAuditLogs(b.wid)).every((r) => r.action !== 'ai.send.mcp'), 'A calls are logged in A, not B');
  });

  it('a token re-signed with B as its workspace, or with a B grant id, is refused', async () => {
    const { POST } = await routeP;
    const claims = unsign(aToken, 'token');
    const bGrant = unsign(bToken, 'token').gid;
    const otherWorkspace = sign({ ...claims, wid: b.wid }, 'token');
    const otherGrant = sign({ ...claims, gid: bGrant }, 'token');
    assert.equal(await verifyAccessToken(otherWorkspace), null, 'A is not a member of B');
    assert.equal(await verifyAccessToken(otherGrant), null, 'B grant is not a grant of A');
    assert.equal((await POST(rpc(otherWorkspace, 'search_students', { query: '비밀' }))).status, 401);
    assert.equal((await POST(rpc(otherGrant, 'search_students', { query: '비밀' }))).status, 401);
    assert.ok(await verifyAccessToken(aToken), 'the real A token still works');
  });
});

describe('admin routes manage accounts, not student data', () => {
  // Policy (unchanged): the admin sees every account and the names of their workspaces (account
  // management); no admin route takes a workspace id or reads another workspace's students, classes,
  // counseling or AI history. The admin's own /api/[name] calls run in the admin's own workspace.
  it('the user list carries no B student data, and admin API calls stay in the admin workspace', async () => {
    const { GET } = await import('../app/api/admin/users/route.js');
    signIn(admin);
    const res = await GET(new Request(ORIGIN + '/api/admin/users'));
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(leaks(body), []);
    assert.equal(body.data.workspace.id, admin.wid);
    assert.deepEqual(leaks((await callApi('getStudentList', {})).body), []);
    // The dev default workspace has seeded students, so the same id may name the admin's own student.
    assert.deepEqual(leaks((await callApi('getStudent', B.only.student_id)).body), []);
    assert.deepEqual(leaks((await callApi('getCounselingNotes', B.only.student_id)).body), []);
  });

  it('a teacher gets 403 from admin routes', async () => {
    const { GET } = await import('../app/api/admin/users/route.js');
    signIn(a);
    assert.equal((await GET(new Request(ORIGIN + '/api/admin/users'))).status, 403);
  });

  it('"invite into my workspace" always means the admin session workspace', async () => {
    const { POST } = await import('../app/api/admin/invites/route.js');
    signIn(admin);
    const out = await (await POST(post('/api/admin/invites', { email: 'sneak@test.local', workspace: 'mine', workspace_id: b.wid }))).json();
    assert.equal(out.ok, true, JSON.stringify(out));
    const invite = JSON.parse(fs.readFileSync(accountsFile(), 'utf8')).invites.find((i) => i.email === 'sneak@test.local');
    assert.equal(invite.workspace_id, admin.wid);
    const bad = await (await POST(post('/api/admin/invites', { email: 'sneak2@test.local', workspace: b.wid }))).json();
    assert.equal(bad.ok, false);
  });
});

describe('deleting workspace A leaves B whole', () => {
  it('B rows, members, pending invites and audit rows survive; A is gone', async () => {
    const bBefore = await snapshot(b.wid);
    const bAuditBefore = await listAuditLogs(b.wid);
    const state = () => JSON.parse(fs.readFileSync(accountsFile(), 'utf8'));
    const bMembersBefore = state().members.filter((m) => m.workspace_id === b.wid);
    const bInvitesBefore = state().invites.filter((i) => i.workspace_id === b.wid);
    assert.equal(bMembersBefore.length, 2);
    assert.equal(bInvitesBefore.filter((i) => !i.used_at && i.email === 'b-pending@test.local').length, 1);

    // A session naming B is not B's owner, so it cannot delete B.
    await assert.rejects(deleteWorkspace({ ...a, wid: b.wid }, { actor: a.uid }, { confirm: WORKSPACE_DELETE_PHRASE }), (e) => e.status === 403);
    await assert.rejects(deleteWorkspace(bMember, { actor: bMember.uid }, { confirm: WORKSPACE_DELETE_PHRASE }), (e) => e.status === 403);
    assert.equal(await snapshot(b.wid), bBefore);

    const out = await deleteWorkspace(a, { actor: a.uid }, { confirm: WORKSPACE_DELETE_PHRASE });
    assert.equal(out.workspace_id, a.wid);
    assert.deepEqual(await workspacesOf(a.uid), []);

    assert.equal(await snapshot(b.wid), bBefore, 'B data unchanged');
    assert.deepEqual(state().members.filter((m) => m.workspace_id === b.wid), bMembersBefore, 'B members unchanged');
    assert.deepEqual(state().invites.filter((i) => i.workspace_id === b.wid), bInvitesBefore, 'B invites unchanged');
    assert.ok(state().workspaces.some((w) => w.id === b.wid));
    assert.equal(await workspaceRoleOf(b.uid, b.wid), 'owner');
    assert.equal(await workspaceRoleOf(bMember.uid, b.wid), 'member');
    assert.deepEqual(await listAuditLogs(b.wid), bAuditBefore, 'B audit rows unchanged');

    // B still works end to end: its pending invite joins B, and B's session sees its students.
    const joined = sessionOf(await acceptInvite(bInviteToken, { password: 'teacher-pass-1' }));
    assert.equal(joined.wid, b.wid);
    signIn(b);
    assert.deepEqual((await callApi('getStudentList', {})).body.data.map((s) => s.name).sort(), [...B_NAMES].sort());
    signIn(a);
    assert.equal((await callApi('getStudentList', {})).status, 401, 'the deleted workspace session is dead');
  });
});
