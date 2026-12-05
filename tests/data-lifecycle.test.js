'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Workspace data, accounts and audit rows live under dev-server/ with the file store: keep them in a temp folder.
// Must run before lib/store.js is loaded.
const originalCwd = process.cwd();
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lms-lifecycle-'));
process.chdir(dataDir);
process.env.LMS_STORE = 'file';
process.env.AUTH_SECRET = 'test-secret';
process.env.NODE_ENV = 'test';
delete process.env.AI_API_KEY;
delete process.env.ANTHROPIC_API_KEY;

const stubs = require('./next-stubs.js');
stubs.install();

const LMS = require('../src/01_Service.js');
const { createMemoryStore, seedDemo } = require('./memory-store.js');
const { withService, listAuditLogs, DEFAULT_WORKSPACE_ID } = require('../lib/store.js');
const { bootstrapAdmin, createInvite, acceptInvite, workspacesOf } = require('../lib/accounts.js');
const { SESSION_COOKIE } = require('../lib/auth.js');
const { sign } = require('../lib/signing.js');
const {
  WORKSPACE_DELETE_PHRASE, buildExport, deleteWorkspace, exportWorkspace, requireOwner, toCsv, workspaceRoleOf
} = require('../lib/workspace-data.js');

after(() => {
  process.chdir(originalCwd);
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const ORIGIN = 'https://lms.test';
const sessionOf = ({ user, workspaceId }) => ({ uid: user.id, wid: workspaceId, ver: user.session_version, email: user.email, role: user.role });
const dataFile = (wid) => path.join(dataDir, 'dev-server', `data-${wid.toLowerCase()}.json`);

function post(url, body) {
  return new Request(ORIGIN + url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, 'x-forwarded-for': '203.0.113.5' },
    body: JSON.stringify(body)
  });
}

function signIn(session) {
  stubs.jar.clear();
  stubs.jar.set(SESSION_COOKIE, sign({ uid: session.uid, wid: session.wid, ver: session.ver, at: Date.now() }, 'session'));
}

/** Class, three students and one lesson each, plus rows about 홍길동 in every table purge must clear. */
function seedFull(service) {
  const demo = seedDemo(service);
  const [hong, kim] = demo.students;
  const classId = demo.class.class_id;
  const date = '2026-09-14';
  service.saveSessionHomework({ lesson_date: date, class_id: classId, items: [{ title: '교재 10쪽' }] });
  service.saveStudentHomeworkItems({ lesson_date: date, class_id: classId, student_id: hong.student_id, items: [{ title: '홍길동 개인 숙제' }] });
  const items = service.getSessionHomework(date, classId).items;
  service.saveHomeworkChecks({
    lesson_date: date,
    class_id: classId,
    check_date: '2026-09-21',
    checks: items.map((it) => ({ student_id: it.student_id || hong.student_id, item_id: it.item_id, status: 'A' }))
      .concat(items.filter((it) => !it.student_id).map((it) => ({ student_id: kim.student_id, item_id: it.item_id, status: 'B' })))
  });
  const note = (student, content) => service.saveCounselingNote({
    student_id: student.student_id, kind: '학부모', counsel_date: date, content,
    follow_up_date: '2026-09-30', follow_up_title: '후속 연락'
  });
  note(hong, '홍길동 학부모 상담 내용');
  note(kim, '김철수 학부모 상담 내용');
  service.saveTask({ due_date: date, kind: 'admin', title: '홍길동 서류', student_id: hong.student_id });
  service.saveTask({ due_date: date, kind: 'admin', title: '일반 업무' });
  service.saveMonthlyReport({ student_id: hong.student_id, year: 2026, month: 9, report_text: '홍길동 9월 보고서' });
  service.saveMonthlyReport({ student_id: kim.student_id, year: 2026, month: 9, report_text: '김철수 9월 보고서' });
  service.saveMakeupSession({ makeup_date: '2026-09-20', kind: '학생', student_id: hong.student_id, title: '홍길동 보강' });
  service.saveAgentTurn({
    message: '홍길동 학생 서류 할 일 추가해줘',
    reply: '승인해 주세요',
    calls: [{ tool: 'create_task', args: { due_date: '2026-09-25', kind: 'admin', title: '홍길동 면담 준비', student_id: hong.student_id } }]
  });
  service.saveAgentTurn({ message: '오늘 일정 알려줘', reply: '일정이 없습니다.' });
  return { ...demo, hong, kim, lee: demo.students[2], classId, date };
}

const TABLES_WITH_STUDENT = ['StudentClasses', 'Lessons', 'HomeworkChecks', 'HomeworkItems', 'CounselingNotes', 'Tasks', 'MonthlyReports', 'MakeupSessions'];

describe('purgeStudent (완전 파기) on the memory store', () => {
  let store;
  let service;
  let seeded;

  before(() => {
    store = createMemoryStore();
    service = LMS.createService(store);
    service.ensureSchema();
    seeded = seedFull(service);
  });

  const rowsFor = (studentId) => Object.fromEntries(TABLES_WITH_STUDENT.map((t) => [t, store.readTable(t).filter((r) => r.student_id === studentId).length]));
  const mentioning = (text) => ['AgentMessages', 'AgentProposals', 'AgentConversations', 'Tasks', 'CounselingNotes', 'MonthlyReports', 'MakeupSessions', 'HomeworkItems']
    .filter((t) => JSON.stringify(store.readTable(t)).includes(text));

  it('has data about the student in every related table before the purge', () => {
    const counts = rowsFor(seeded.hong.student_id);
    for (const table of TABLES_WITH_STUDENT) assert.ok(counts[table] > 0, `${table} has rows for the student`);
    assert.ok(mentioning('홍길동').includes('AgentMessages'));
  });

  it('refuses without the exact name, and changes nothing', () => {
    const before = JSON.stringify(Object.fromEntries(Object.keys(LMS.TABLES).map((t) => [t, store.readTable(t)])));
    for (const confirm of [undefined, '', '홍길', '홍길동동', 'x']) {
      assert.throws(() => service.purgeStudent({ student_id: seeded.hong.student_id, confirm_name: confirm }), /이름이 일치하지/);
    }
    assert.throws(() => service.purgeStudent({ student_id: 'STU_999999', confirm_name: '홍길동' }), /학생 정보를 찾을 수 없습니다/);
    assert.throws(() => service.purgeStudent(), /학생 정보를 찾을 수 없습니다/);
    assert.equal(JSON.stringify(Object.fromEntries(Object.keys(LMS.TABLES).map((t) => [t, store.readTable(t)]))), before);
  });

  it('removes the student and every related row, and nothing about other students', () => {
    const kimBefore = rowsFor(seeded.kim.student_id);
    const leeBefore = rowsFor(seeded.lee.student_id);
    // Unrelated chat that only shares a common name substring must not be purged by name match.
    service.saveAgentTurn({
      message: '민수 학생 일정은?',
      reply: '홍길동이라는 단어가 들어가도 student_id가 없으면 남습니다.'
    });
    const out = service.purgeStudent({ student_id: seeded.hong.student_id, confirm_name: '홍길동' });
    assert.equal(out.student_id, seeded.hong.student_id);
    assert.equal(out.removed.Students, 1);
    for (const table of TABLES_WITH_STUDENT) assert.ok(out.removed[table] > 0, `${table} reported`);

    assert.equal(store.readTable('Students').some((s) => s.student_id === seeded.hong.student_id), false);
    assert.deepEqual(rowsFor(seeded.hong.student_id), Object.fromEntries(TABLES_WITH_STUDENT.map((t) => [t, 0])));
    assert.deepEqual(mentioning(seeded.hong.student_id), [], 'no row mentions the id any more');
    assert.ok(!mentioning('홍길동').includes('AgentProposals'));
    assert.ok(!store.readTable('AgentMessages').some((m) => m.content.includes('서류 할 일')), 'proposal-linked AI turn is gone');

    assert.deepEqual(rowsFor(seeded.kim.student_id), kimBefore);
    assert.deepEqual(rowsFor(seeded.lee.student_id), leeBefore);
    assert.equal(store.readTable('Students').length, 2);
    assert.ok(store.readTable('Classes').some((c) => c.class_id === seeded.classId), 'the class stays');
    assert.ok(store.readTable('HomeworkItems').some((i) => !i.student_id), 'class homework items stay');
    assert.ok(store.readTable('Tasks').some((t) => t.title === '일반 업무'));
    assert.ok(store.readTable('AgentMessages').some((m) => m.content.includes('오늘 일정')), 'unrelated AI history stays');
    assert.ok(store.readTable('AgentMessages').some((m) => m.content.includes('홍길동이라는 단어')), 'name-only chat is not false-positive purged');
    assert.throws(() => service.getStudent(seeded.hong.student_id), /학생 정보를 찾을 수 없습니다/);
  });

  it('cannot be purged twice', () => {
    assert.throws(() => service.purgeStudent({ student_id: seeded.hong.student_id, confirm_name: '홍길동' }), /학생 정보를 찾을 수 없습니다/);
  });

  it('is a public API function (the UI calls it) and sits next to the other student functions', () => {
    const { PUBLIC_API } = require('../lib/public-api.js');
    assert.ok(PUBLIC_API.has('purgeStudent'));
    assert.equal(PUBLIC_API.has('exportWorkspaceData'), false, 'the export stays server-only (owner check)');
  });
});

describe('purgeStudent through withService records the purge without the name', () => {
  it('writes student.purge with the id only', async () => {
    await bootstrapAdmin({ email: 'admin@test.local', password: 'admin-pass-1' });
    const t = sessionOf(await acceptInvite((await createInvite({ email: 'purge@test.local' })).token, { password: 'teacher-pass-1' }));
    const s = await withService(t.wid, (api) => api.createStudent({ name: '파기대상', grade: '중1', status: '재원' }));
    await assert.rejects(withService(t.wid, (api) => api.purgeStudent({ student_id: s.student_id, confirm_name: '틀림' }), { actor: t.uid }), /이름이 일치하지/);
    await withService(t.wid, (api) => api.purgeStudent({ student_id: s.student_id, confirm_name: '파기대상' }), { actor: t.uid });
    const rows = await listAuditLogs(t.wid);
    assert.deepEqual(rows.map((r) => `${r.action}:${r.target}`), [`student.purge:${s.student_id}`]);
    assert.ok(!JSON.stringify(rows).includes('파기대상'));
  });
});

describe('workspace export and deletion', () => {
  let admin;
  let a;
  let aMember;
  let b;
  let aStudents;
  let bStudents;

  const make = async (email, opts = {}) => sessionOf(await acceptInvite((await createInvite({ email, ...opts })).token, { password: 'teacher-pass-1' }));
  const auditOf = async (wid) => (await listAuditLogs(wid)).map((r) => `${r.action}:${r.target}`);

  before(async () => {
    admin = sessionOf({ user: (await require('../lib/accounts.js').findUserByEmail('admin@test.local')), workspaceId: DEFAULT_WORKSPACE_ID });
    a = await make('owner-a@test.local');
    b = await make('owner-b@test.local');
    aMember = await make('member-a@test.local', { workspaceId: a.wid });
    const fill = (wid, names) => withService(wid, (api) => {
      const cls = api.createClass({ class_name: `${names[0]}의 반` });
      const made = names.map((name) => api.createStudent({ name, grade: '중2', status: '재원', parent_phone: '010-0000-0000', class_id: cls.class_id }));
      api.saveCounselingNote({ student_id: made[0].student_id, kind: '학생', counsel_date: '2026-09-14', content: `${names[0]} 상담 "따옴표", 쉼표` });
      api.saveLessonsBatch([{ class_id: cls.class_id, student_id: made[0].student_id, lesson_date: '2026-09-14', attendance: '출석', special_note: '=SUM(A1)' }]);
      return made;
    });
    aStudents = await fill(a.wid, ['에이학생', '에이둘']);
    bStudents = await fill(b.wid, ['비학생', '비둘']);
  });

  it('knows the owner from a plain member, and refuses the member', async () => {
    assert.equal(await workspaceRoleOf(a.uid, a.wid), 'owner');
    assert.equal(await workspaceRoleOf(aMember.uid, a.wid), 'member');
    assert.equal(await workspaceRoleOf(a.uid, b.wid), null);
    assert.equal(await workspaceRoleOf('nope', a.wid), null);
    await requireOwner(a);
    await assert.rejects(requireOwner(aMember), (e) => e.status === 403 && e.expose === true);
    await assert.rejects(requireOwner({ ...a, wid: b.wid }), (e) => e.status === 403, 'owner of A is nothing in B');
    await assert.rejects(exportWorkspace(aMember, { actor: aMember.uid }, { format: 'json' }), /소유자만/);
    await assert.rejects(deleteWorkspace(aMember, { actor: aMember.uid }, { confirm: WORKSPACE_DELETE_PHRASE }), /소유자만/);
    assert.deepEqual(await auditOf(a.wid), [], 'refused attempts are not exports');
  });

  it('exports only the caller workspace (JSON) and logs it', async () => {
    const file = await exportWorkspace(a, { actor: a.uid, ip: '203.0.113.5' }, { format: 'json' });
    assert.match(file.filename, /^lms-export-\d{8}\.json$/);
    assert.match(file.contentType, /application\/json/);
    const data = JSON.parse(file.body);
    assert.equal(data.workspace_id, a.wid);
    assert.deepEqual(data.tables.Students.map((s) => s.name).sort(), ['에이둘', '에이학생']);
    assert.equal(data.tables.CounselingNotes.length, 1);
    assert.equal(data.tables.Lessons.length, 1);
    assert.ok(data.tables.Classes.length === 1 && data.tables.Classes[0].class_name === '에이학생의 반');
    for (const secret of ['비학생', '비둘', '비학생의 반', 'OAuthJti', 'OAuthGrants']) assert.ok(!file.body.includes(secret), secret);
    assert.deepEqual(await auditOf(a.wid), ['workspace.export:json']);
  });

  it('exports CSV per table with escaping, a formula guard, and only own rows', async () => {
    const students = await exportWorkspace(a, { actor: a.uid }, { format: 'csv', table: 'students' });
    assert.match(students.filename, /^lms-students-\d{8}\.csv$/);
    assert.ok(students.body.startsWith('\ufeffstudent_id,name,grade,school,'));
    assert.ok(students.body.includes('에이학생') && students.body.includes('에이둘'));
    assert.ok(!students.body.includes('비학생'));
    const notes = await exportWorkspace(a, { actor: a.uid }, { format: 'csv', table: 'counseling_notes' });
    assert.ok(notes.body.includes('"에이학생 상담 ""따옴표"", 쉼표"'), 'quotes and commas are escaped');
    const lessons = await exportWorkspace(a, { actor: a.uid }, { format: 'csv', table: 'lessons' });
    assert.ok(lessons.body.includes("'=SUM(A1)"), 'a formula cell is neutralised');
    assert.ok(!lessons.body.includes(',=SUM'), 'no raw formula cell');
    for (const table of ['classes', 'class_members']) {
      const f = await buildExport(a.wid, { format: 'csv', table });
      assert.ok(!f.body.includes('비학생'), table);
    }
    assert.deepEqual((await auditOf(a.wid)).filter((x) => x.startsWith('workspace.export:csv')).sort(),
      ['workspace.export:csv:counseling_notes', 'workspace.export:csv:lessons', 'workspace.export:csv:students']);
    await assert.rejects(buildExport(a.wid, { format: 'csv', table: 'AgentMessages' }), /형식이 올바르지/);
    await assert.rejects(buildExport(a.wid, { format: 'xml' }), /형식이 올바르지/);
    assert.equal(toCsv(['a', 'b'], [{ a: 'x', b: '-5' }, { a: '-x', b: { k: 1 } }]), '\ufeffa,b\r\nx,-5\r\n\'-x,"{""k"":1}"\r\n');
  });

  it('the export route is owner-only and answers 401 / 403 / a download', async () => {
    const { POST } = await import('../app/api/workspace/export/route.js');
    stubs.jar.clear();
    assert.equal((await POST(post('/api/workspace/export', { format: 'json' }))).status, 401);
    signIn(aMember);
    const refused = await POST(post('/api/workspace/export', { format: 'json' }));
    assert.equal(refused.status, 403);
    assert.equal((await refused.json()).code, 'OWNER_ONLY');
    signIn(b);
    const ok = await POST(post('/api/workspace/export', { format: 'json' }));
    assert.equal(ok.status, 200);
    assert.match(ok.headers.get('Content-Disposition'), /attachment; filename="lms-export-\d{8}\.json"/);
    assert.equal(ok.headers.get('Cache-Control'), 'no-store');
    const names = JSON.parse(await ok.text()).tables.Students.map((s) => s.name).sort();
    assert.deepEqual(names, ['비둘', '비학생']);
    const bad = await POST(post('/api/workspace/export', { format: 'yaml' }));
    assert.equal((await bad.json()).ok, false);
  });

  it('refuses to delete without the phrase, for the default workspace, or as a member', async () => {
    for (const confirm of [undefined, '', '삭제', '작업공간 삭제', `${WORKSPACE_DELETE_PHRASE}!`]) {
      await assert.rejects(deleteWorkspace(a, { actor: a.uid }, { confirm }), /확인 문구가 일치하지/, String(confirm));
    }
    await assert.rejects(deleteWorkspace({ ...admin, wid: DEFAULT_WORKSPACE_ID }, { actor: admin.uid }, { confirm: WORKSPACE_DELETE_PHRASE }), /기본 작업공간/);
    assert.equal((await withService(a.wid, (api) => api.getStudentList({}))).length, 2, 'nothing was deleted');
    assert.ok(fs.existsSync(dataFile(a.wid)));
  });

  it('deleting A removes its data and memberships, leaves B alone, and keeps only audit rows', async () => {
    const bBefore = fs.readFileSync(dataFile(b.wid), 'utf8');
    const bExportBefore = JSON.parse((await buildExport(b.wid, { format: 'json' })).body).tables;
    const out = await deleteWorkspace(a, { actor: a.uid, ip: '203.0.113.5' }, { confirm: ` ${WORKSPACE_DELETE_PHRASE} ` });
    assert.equal(out.workspace_id, a.wid);
    assert.equal(out.removed_members, 2);
    assert.deepEqual(out.orphaned_user_ids.sort(), [a.uid, aMember.uid].sort());

    assert.equal(fs.existsSync(dataFile(a.wid)), false, 'the data file is gone');
    assert.deepEqual(await workspacesOf(a.uid), []);
    assert.deepEqual(await workspacesOf(aMember.uid), []);
    assert.equal(await workspaceRoleOf(a.uid, a.wid), null);
    const accounts = JSON.parse(fs.readFileSync(path.join(dataDir, 'dev-server', 'accounts.json'), 'utf8'));
    assert.ok(!accounts.workspaces.some((w) => w.id === a.wid));
    assert.ok(!accounts.members.some((m) => m.workspace_id === a.wid));

    // B is exactly as before, in the data file and through the service.
    assert.equal(fs.readFileSync(dataFile(b.wid), 'utf8'), bBefore);
    assert.deepEqual(JSON.parse((await buildExport(b.wid, { format: 'json' })).body).tables, bExportBefore);
    assert.deepEqual(await workspacesOf(b.uid), [{ id: b.wid, name: accounts.workspaces.find((w) => w.id === b.wid).name, role: 'owner' }]);
    assert.deepEqual((await withService(b.wid, (api) => api.getStudentList({}))).map((s) => s.name).sort(), ['비둘', '비학생']);

    // The audit rows are what remains of A: ids and action names only.
    const rows = await listAuditLogs(a.wid);
    assert.ok(rows.some((r) => r.action === 'workspace.delete' && r.target === a.wid && r.actor_id === a.uid));
    assert.ok(rows.some((r) => r.action === 'workspace.export'), 'earlier audit rows stay');
    const text = JSON.stringify(rows);
    for (const name of ['에이학생', '에이둘', '에이학생의 반', 'owner-a@test.local']) assert.ok(!text.includes(name), name);
    assert.ok((await auditOf(b.wid)).every((x) => !x.startsWith('workspace.delete')), 'nothing was logged against B');
  });

  it('after deletion the old session no longer works, and the delete route works only once for the owner', async () => {
    const { POST } = await import('../app/api/workspace/delete/route.js');
    signIn(a);
    const gone = await POST(post('/api/workspace/delete', { confirm: WORKSPACE_DELETE_PHRASE }));
    assert.equal(gone.status, 401, 'the session of a deleted workspace is refused');

    const c = await make('owner-c@test.local');
    const m = await make('member-c@test.local', { workspaceId: c.wid });
    await withService(c.wid, (api) => api.createStudent({ name: '씨학생', grade: '중1', status: '재원' }));
    signIn(m);
    assert.equal((await POST(post('/api/workspace/delete', { confirm: WORKSPACE_DELETE_PHRASE }))).status, 403);
    signIn(c);
    const wrong = await POST(post('/api/workspace/delete', { confirm: '아니오' }));
    assert.equal((await wrong.json()).ok, false);
    assert.ok(fs.existsSync(dataFile(c.wid)));
    const done = await POST(post('/api/workspace/delete', { confirm: WORKSPACE_DELETE_PHRASE }));
    assert.equal(done.status, 200);
    assert.deepEqual((await done.json()).data, { workspace_id: c.wid, removed_members: 2 });
    assert.equal(fs.existsSync(dataFile(c.wid)), false);
    assert.equal(stubs.jar.has(SESSION_COOKIE), false, 'the cookie is cleared');
    assert.deepEqual((await auditOf(c.wid)), [`workspace.delete:${c.wid}`]);
    assert.equal(aStudents.length + bStudents.length, 4);
  });
});
