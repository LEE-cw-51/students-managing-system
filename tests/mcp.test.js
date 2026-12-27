'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// The /api/mcp route reads Settings through withService and checks tokens against accounts: keep the
// file stores in a temp folder, never in dev-server/. Must run before lib/store.js is loaded.
const originalCwd = process.cwd();
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lms-mcp-'));
process.chdir(dataDir);
process.env.LMS_STORE = 'file';
process.env.AUTH_SECRET = 'test-secret';
process.env.NODE_ENV = 'test';

const LMS = require('../src/01_Service.js');
const { createMemoryStore, seedDemo } = require('./memory-store.js');
const { AGENT_TOOLS, assistantTools, getAgentTool, mcpTools, toolDefinitions } = require('../lib/agent-tools.js');
const { MCP_READ_TOOLS } = require('../lib/mcp-tools/index.js');
const { anthropicToolDefinitions } = require('../lib/agent-anthropic.js');
const { listTools, handleToolCall, handleMcpRequest, mcpRateLimit, MCP_RATE_LIMIT_DEFAULT } = require('../lib/mcp-server.js');
const { readWriteMode } = require('../lib/write-policy.js');
const MCP_WRITE_MODES = LMS.MCP_WRITE_MODES;
const normalizeWriteMode = LMS.normalizeMcpWriteMode;
const { APP_SESSION, apply, reject } = require('../lib/proposals.js');
const { withService, DEFAULT_WORKSPACE_ID, listAuditLogs } = require('../lib/store.js');
const { exchangeToken, issueAuthorizationCode, pkceChallenge, registerClient, tokenRunner, validateAuthorizeParams, verifyAccessToken } = require('../lib/oauth.js');
const { bootstrapAdmin, createInvite, acceptInvite, setUserDisabled } = require('../lib/accounts.js');
const { sign } = require('../lib/signing.js');

after(() => {
  process.chdir(originalCwd);
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const READ_NAMES = AGENT_TOOLS.filter((t) => t.kind === 'read').map((t) => t.name);
const WRITE_NAMES = AGENT_TOOLS.filter((t) => t.kind === 'write').map((t) => t.name);

function setup() {
  const store = createMemoryStore();
  const api = LMS.createService(store);
  const demo = seedDemo(api);
  const [hong] = demo.students;
  // Like withService: every step reads the store again, so reads must not use api's cache.
  const lessonOf = (sid) => LMS.createService(store).getStudentLessons(sid, '2026-09-14', '2026-09-14')[0];
  const run = async (fn) => fn(LMS.createService(store));
  return { store, api, hong, lessonOf, run };
}

const parse = (result) => JSON.parse(result.content[0].text);

function rpc(body, headers = {}) {
  return new Request('https://lms.test/api/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers },
    body: JSON.stringify(body)
  });
}

const INIT = {
  jsonrpc: '2.0', id: 1, method: 'initialize',
  params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } }
};
const LIST = { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} };

describe('mcp write modes', () => {
  it('normalises unknown values to read_only and reads the mode from Settings', async () => {
    assert.deepEqual(MCP_WRITE_MODES, ['read_only', 'proposal']);
    assert.equal(normalizeWriteMode(' proposal '), 'proposal');
    ['', null, undefined, 'DIRECT', 'write', 'CLAUDE_APPROVE'].forEach((v) => assert.equal(normalizeWriteMode(v), 'read_only'));
    const { api, run } = setup();
    assert.equal(await readWriteMode(run), 'read_only');
    api.saveSettings({ mcp_write_mode: 'proposal' });
    assert.equal(await readWriteMode(run), 'proposal');
  });

  it('maps the removed claude_approve mode to proposal on read and on save, without a migration', async () => {
    assert.equal(normalizeWriteMode('claude_approve'), 'proposal');
    assert.equal(normalizeWriteMode(' claude_approve '), 'proposal');
    assert.deepEqual(listTools('claude_approve'), listTools('proposal'));
    const { store, api, run } = setup();
    store.writeTable('Settings', LMS.settingsToRows({ ...api.getSettings(), mcp_write_mode: 'claude_approve' }));
    assert.equal(await readWriteMode(run), 'proposal');
    assert.equal(parse(await handleToolCall('get_settings', {}, { run, mode: 'claude_approve' })).mcp_write_mode, 'proposal');
    // The settings page resends the stored value; other saves rewrite it too.
    assert.equal(LMS.createService(store).saveSettings({ mcp_write_mode: 'claude_approve' }).mcp_write_mode, 'proposal');
    store.writeTable('Settings', LMS.settingsToRows({ ...api.getSettings(), mcp_write_mode: 'claude_approve' }));
    assert.equal(LMS.createService(store).saveSettings({ contact: '010-1111-2222' }).mcp_write_mode, 'proposal');
    assert.equal(LMS.createService(store).getSettings().mcp_write_mode, 'proposal');
  });

  it('maps the removed direct mode to proposal, keeping write tools but queued', async () => {
    assert.equal(normalizeWriteMode('direct'), 'proposal');
    assert.equal(normalizeWriteMode(' direct '), 'proposal');
    assert.deepEqual(listTools('direct'), listTools('proposal'));
    const { store, api, run } = setup();
    store.writeTable('Settings', LMS.settingsToRows({ ...api.getSettings(), mcp_write_mode: 'direct' }));
    assert.equal(await readWriteMode(run), 'proposal');
    assert.equal(LMS.createService(store).saveSettings({ mcp_write_mode: 'direct' }).mcp_write_mode, 'proposal');
    assert.equal(LMS.createService(store).getSettings().mcp_write_mode, 'proposal');
  });

  it('saveSettings rejects unknown write modes; blank or an already-stored unknown value falls back to read_only', () => {
    const { store, api } = setup();
    api.saveSettings({ mcp_write_mode: 'proposal' });
    ['write', 'DIRECT', 'full'].forEach((v) => {
      assert.throws(() => LMS.createService(store).saveSettings({ mcp_write_mode: v, academy_name: '바뀜' }), /조회만\(read_only\), 승인 대기 제안\(proposal\) 중에서만/);
    });
    // Nothing was written by the rejected saves.
    assert.equal(LMS.createService(store).getSettings().mcp_write_mode, 'proposal');
    assert.notEqual(LMS.createService(store).getSettings().academy_name, '바뀜');
    assert.equal(LMS.createService(store).saveSettings({ mcp_write_mode: ' proposal ' }).mcp_write_mode, 'proposal');
    assert.equal(LMS.createService(store).saveSettings({ mcp_write_mode: '' }).mcp_write_mode, 'read_only');
    // A hand-edited value in the sheet must not block the settings page, which resends it.
    store.writeTable('Settings', LMS.settingsToRows({ ...api.getSettings(), mcp_write_mode: 'write' }));
    assert.equal(LMS.createService(store).saveSettings({ mcp_write_mode: 'write', academy_name: '새 이름' }).mcp_write_mode, 'read_only');
    assert.equal(LMS.createService(store).getSettings().academy_name, '새 이름');
    // Saves without the key leave the mode alone.
    assert.equal(LMS.createService(store).saveSettings({ contact: '010-0000-0000' }).mcp_write_mode, 'read_only');
  });

  it('bulk write tools cap their arrays with maxItems', () => {
    const schema = (name) => listTools('proposal').find((t) => t.name === name).inputSchema.properties;
    assert.equal(schema('save_lessons_batch').items.maxItems, LMS.AGENT_BATCH_MAX);
    assert.equal(schema('set_students_status').student_ids.maxItems, LMS.AGENT_BATCH_MAX);
    assert.equal(schema('move_students').student_ids.maxItems, LMS.AGENT_BATCH_MAX);
    assert.equal(schema('create_makeup').student_ids.maxItems, LMS.AGENT_BATCH_MAX);
    assert.equal(schema('save_session_homework').titles.maxItems, LMS.AGENT_BATCH_MAX);
    assert.equal(schema('save_student_homework_items').titles.maxItems, LMS.AGENT_BATCH_MAX);
    assert.equal(schema('save_homework_checks').checks.maxItems, LMS.AGENT_CHECKS_MAX);
    assert.equal(schema('set_exam_period_suspended_classes').class_ids.maxItems, LMS.AGENT_BATCH_MAX);
    assert.equal(schema('save_school_exams_batch').exams.maxItems, LMS.AGENT_BATCH_MAX);
  });

  it('read_only lists only the read tools, marked read-only', () => {
    const tools = listTools('read_only');
    assert.deepEqual(tools.map((t) => t.name), READ_NAMES);
    tools.forEach((t) => {
      assert.equal(t.annotations.readOnlyHint, true, t.name);
      assert.equal(t.annotations.destructiveHint, false, t.name);
      assert.equal(t.inputSchema.type, 'object', t.name);
    });
    assert.deepEqual(listTools('nonsense').map((t) => t.name), READ_NAMES);
  });

  it('proposal lists write tools, destructive unless marked otherwise, and says approval is needed', () => {
    const tools = listTools('proposal');
    assert.deepEqual(tools.map((t) => t.name), [...READ_NAMES, ...WRITE_NAMES]);
    tools.filter((t) => WRITE_NAMES.includes(t.name)).forEach((t) => {
      assert.equal(t.annotations.readOnlyHint, false, t.name);
      assert.equal(t.annotations.destructiveHint, getAgentTool(t.name).destructive !== false, t.name);
      if (/^(delete|cancel|close|archive|remove)_/.test(t.name)) assert.equal(t.annotations.destructiveHint, true, t.name);
      assert.match(t.description, /^\[승인 필요\] /, t.name);
      assert.match(t.description, /AI 비서에서 승인/, t.name);
      assert.equal(t.description.match(/\[승인 필요\]/g).length, 1, t.name);
    });
  });

  it('marks every write tool as needing approval, destructive or not', () => {
    const writes = listTools('proposal').filter((t) => WRITE_NAMES.includes(t.name));
    assert.ok(writes.some((t) => t.annotations.destructiveHint) && writes.some((t) => !t.annotations.destructiveHint));
    writes.forEach((t) => assert.match(t.description, /^\[승인 필요\] .*AI 비서에서 승인/, t.name));
  });
});

describe('mcp tool surfaces', () => {
  const MCP_ONLY_READS = MCP_READ_TOOLS.map((t) => t.name);
  const MCP_ONLY_WRITES = LMS.agentActions.list().filter((a) => !a.surfaces.includes('assistant')).map((a) => a.name);
  const MCP_ONLY = [...MCP_ONLY_READS, ...MCP_ONLY_WRITES];

  it('read_only lists every read tool, including the MCP-only ones, and no write tool', () => {
    const names = listTools('read_only').map((t) => t.name);
    assert.equal(MCP_ONLY_READS.length, 25);
    MCP_ONLY_READS.forEach((n) => assert.ok(names.includes(n), n));
    assert.ok(names.every((n) => getAgentTool(n).kind === 'read'));
    assert.equal(names.length, READ_NAMES.length);
  });

  it('proposal lists every write tool, each backed by a write action', () => {
    assert.equal(MCP_ONLY_WRITES.length, 43);
    const names = listTools('proposal').map((t) => t.name);
    WRITE_NAMES.forEach((n) => assert.ok(names.includes(n), n));
    assert.deepEqual([...WRITE_NAMES].sort(), LMS.agentActions.list().map((a) => a.name).sort());
  });

  it('never exposes a settings writer; get_settings hides tokens and allowed emails', async () => {
    const names = mcpTools().map((t) => t.name);
    assert.deepEqual(names.filter((n) => /setting/.test(n)), ['get_settings']);
    assert.ok(!LMS.agentActions.list().some((a) => /setting/i.test(a.name)));
    const { api, run, store } = setup();
    api.saveSettings({ academy_name: '테스트 학원' });
    api.disconnectAllMcpConnections();
    // allowed_emails is not a key the settings screen saves: put it there as old data has it.
    store.writeTable('Settings', LMS.settingsToRows({ ...LMS.createService(store).getSettings(), allowed_emails: 'a@b.c' }));
    assert.equal(LMS.createService(store).getSettings().mcp_token_version, '1');
    assert.equal(LMS.createService(store).getSettings().allowed_emails, 'a@b.c');
    const out = parse(await handleToolCall('get_settings', {}, { run, mode: 'proposal' }));
    assert.equal(out.academy_name, '테스트 학원');
    assert.equal('mcp_token_version' in out, false);
    assert.equal('allowed_emails' in out, false);
  });

  it('the in-app assistant gets only its own tools, never the MCP-only ones', () => {
    const openAi = toolDefinitions().map((d) => d.function.name);
    const anthropic = anthropicToolDefinitions().map((d) => d.name);
    const assistant = assistantTools().map((t) => t.name);
    assert.equal(assistant.length, 18);
    assert.deepEqual(openAi, assistant);
    assert.deepEqual(anthropic, assistant);
    MCP_ONLY.forEach((n) => {
      assert.ok(!openAi.includes(n), n);
      assert.ok(!anthropic.includes(n), n);
    });
  });

  it('handleToolCall rejects an unknown tool, and a write tool in read_only', async () => {
    const { store, run } = setup();
    const unknown = await handleToolCall('save_settings', {}, { run, mode: 'proposal' });
    assert.equal(unknown.isError, true);
    assert.match(unknown.content[0].text, /없는 도구/);
    const hidden = await handleToolCall('create_task', { due_date: '2026-09-20', title: 'x' }, { run, mode: 'read_only' });
    assert.equal(hidden.isError, true);
    assert.match(hidden.content[0].text, /없는 도구/);
    assert.equal(store.readTable('AgentProposals').length, 0);
    assert.equal(store.readTable('Tasks').filter((t) => t.title === 'x').length, 0);
  });

  it('an MCP-only write tool is saved only once its proposal is approved', async () => {
    const { store, hong, run } = setup();
    const res = await handleToolCall('create_task', { due_date: '2026-09-20', kind: 'admin', title: '교재 주문', student_id: hong.student_id }, { run, mode: 'proposal' });
    assert.equal(res.isError, undefined, res.content[0].text);
    const out = parse(res);
    assert.match(out.status, /^승인 대기에 추가했습니다\. 아직 저장되지 않았고/);
    assert.equal(store.readTable('Tasks').filter((t) => t.title === '교재 주문').length, 0);
    assert.equal(store.readTable('AgentProposals')[0].status, 'pending');
    const applied = await apply(APP_SESSION, { proposal_id: out.proposal_id }, run);
    assert.equal(applied.verification_status, 'verified');
    assert.equal(store.readTable('Tasks').filter((t) => t.title === '교재 주문').length, 1);
    assert.equal(store.readTable('AgentProposals')[0].status, 'applied');
  });
});

describe('mcp tool calls', () => {
  it('runs a read tool through run', async () => {
    const { hong, run } = setup();
    const res = await handleToolCall('search_students', { query: '길동' }, { run, mode: 'read_only' });
    assert.equal(res.isError, undefined);
    const out = parse(res);
    assert.equal(out.count, 1);
    assert.equal(out.students[0].student_id, hong.student_id);
  });

  it('with real_name_ai off, tool results use aliases and omit counseling body', async () => {
    const { api, hong, run } = setup();
    assert.equal(api.getSettings().real_name_ai, 'off');
    api.saveCounselingNote({
      student_id: hong.student_id, kind: '학부모', counsel_date: '2026-09-14',
      title: '비공개 상담', content: '아버지 사업으로 집중이 어렵다고 함'
    });
    const search = parse(await handleToolCall('search_students', { query: '길동' }, { run, mode: 'read_only' }));
    assert.equal(search.count, 1);
    assert.equal(search.students[0].student_id, hong.student_id);
    assert.notEqual(search.students[0].name, '홍길동');
    assert.match(search.students[0].name, /^S\d+$/);
    assert.ok(!JSON.stringify(search).includes('홍길동'));

    const notes = parse(await handleToolCall('get_counseling_notes', { student_id: hong.student_id }, { run, mode: 'read_only' }));
    const blob = JSON.stringify(notes);
    assert.ok(!blob.includes('아버지 사업'));
    assert.ok(!blob.includes('비공개 상담'));
    assert.ok(!blob.includes('홍길동'));
    assert.ok(blob.includes('상담 원문은 외부 AI에 보내지 않습니다'));

    api.saveSettings({ real_name_ai: 'on' });
    const real = parse(await handleToolCall('search_students', { query: '길동' }, { run, mode: 'read_only' }));
    assert.equal(real.students[0].name, '홍길동');
    const realNotes = parse(await handleToolCall('get_counseling_notes', { student_id: hong.student_id }, { run, mode: 'read_only' }));
    assert.ok(JSON.stringify(realNotes).includes('아버지 사업'));
  });

  it('with real_name_ai off, an alias Claude writes back is saved as the real name', async () => {
    const { store, run, hong } = setup();
    const ref = parse(await handleToolCall('search_students', { query: '길동' }, { run, mode: 'read_only' })).students[0].name;
    assert.match(ref, /^S\d+$/);
    const res = parse(await handleToolCall('create_task', {
      due_date: '2026-09-20', kind: 'admin', title: `${ref} 어머니께 교재 안내`, student_id: hong.student_id
    }, { run, mode: 'proposal' }));
    assert.match(res.status, /승인 대기/);
    const stored = JSON.stringify(store.readTable('AgentProposals'));
    assert.ok(stored.includes('홍길동 어머니께 교재 안내'), stored);
    assert.ok(!stored.includes(`${ref} 어머니께`), stored);
    // What goes back to Claude is still the alias.
    assert.ok(!JSON.stringify(res).includes('홍길동'), JSON.stringify(res));
  });

  it('returns errors as readable tool results', async () => {
    const { run } = setup();
    const unknown = await handleToolCall('drop_tables', {}, { run, mode: 'proposal' });
    assert.equal(unknown.isError, true);
    assert.match(unknown.content[0].text, /없는 도구/);
    const bad = await handleToolCall('update_attendance', { lesson_id: 'LES-9999', attendance: '결석' }, { run, mode: 'proposal' });
    assert.equal(bad.isError, true);
    assert.match(bad.content[0].text, /찾을 수 없습니다/);
  });

  it('read_only refuses write tools and changes nothing', async () => {
    const { store, hong, lessonOf, run } = setup();
    const res = await handleToolCall('update_attendance', { lesson_id: lessonOf(hong.student_id).lesson_id, attendance: '결석' }, { run, mode: 'read_only' });
    assert.equal(res.isError, true);
    assert.equal(lessonOf(hong.student_id).attendance, '출석');
    assert.equal(store.readTable('AgentProposals').length, 0);
  });

  it('proposal mode adds a pending proposal without saving the change', async () => {
    const { store, hong, lessonOf, run } = setup();
    const res = await handleToolCall('update_attendance', { lesson_id: lessonOf(hong.student_id).lesson_id, attendance: '결석' }, { run, mode: 'proposal' });
    assert.equal(res.isError, undefined);
    const out = parse(res);
    assert.match(out.status, /승인 대기/);
    assert.match(out.change, /S\d+ · 2026-09-14 중2 A반 출결: 출석 → 결석/);
    assert.ok(!out.change.includes('홍길동'));
    assert.equal(lessonOf(hong.student_id).attendance, '출석');
    const proposals = store.readTable('AgentProposals');
    assert.equal(proposals.length, 1);
    assert.equal(proposals[0].proposal_id, out.proposal_id);
    assert.equal(proposals[0].status, 'pending');
    const conv = LMS.createService(store).listAgentConversations()[0];
    assert.match(conv.title, /^\[Claude 커넥터\]/);
  });

  it('queues creates and destructive changes alike, writing nothing until approval', async () => {
    const { store, hong, lessonOf, run } = setup();
    assert.equal(getAgentTool('create_task').destructive, false);
    assert.notEqual(getAgentTool('update_attendance').destructive, false);
    // A stored legacy 'direct' behaves exactly like proposal.
    for (const mode of ['proposal', 'direct']) {
      const create = parse(await handleToolCall('create_task', { due_date: '2026-09-20', kind: 'admin', title: `교재 ${mode}` }, { run, mode }));
      const destroy = parse(await handleToolCall('update_attendance', { lesson_id: lessonOf(hong.student_id).lesson_id, attendance: '결석' }, { run, mode }));
      [create, destroy].forEach((out) => {
        assert.match(out.status, /^승인 대기에 추가했습니다\. 아직 저장되지 않았고/);
        assert.equal('after' in out, false);
      });
      assert.equal(store.readTable('Tasks').filter((t) => t.title === `교재 ${mode}`).length, 0);
      assert.equal(lessonOf(hong.student_id).attendance, '출석');
    }
    const proposals = store.readTable('AgentProposals');
    assert.equal(proposals.length, 4);
    assert.ok(proposals.every((p) => p.status === 'pending'));
    const attendance = proposals.find((p) => /update_attendance/.test(JSON.stringify(p.calls)));
    await apply(APP_SESSION, { proposal_id: attendance.proposal_id }, run);
    assert.equal(lessonOf(hong.student_id).attendance, '결석');
  });
});

describe('mcp proposals (approval only in the app)', () => {
  const queueTask = async (run, title) => parse(await handleToolCall(
    'create_task', { due_date: '2026-09-20', kind: 'admin', title }, { run, mode: 'proposal' }
  ));
  const tasksTitled = (store, title) => store.readTable('Tasks').filter((t) => t.title === title).length;
  const REMOVED = ['approve_proposals', 'reject_proposals'];

  it('offers no approve or reject tool in any mode, including a stored claude_approve', async () => {
    const { store, run } = setup();
    const { proposal_id } = await queueTask(run, '교재 주문');
    for (const mode of ['read_only', 'proposal', 'direct', 'claude_approve', 'nonsense']) {
      const names = listTools(mode).map((t) => t.name);
      REMOVED.forEach((n) => assert.ok(!names.includes(n), `${mode} ${n}`));
      for (const name of REMOVED) {
        const res = await handleToolCall(name, { proposal_ids: [proposal_id] }, { run, mode });
        assert.equal(res.isError, true, `${mode} ${name}`);
        assert.match(res.content[0].text, /없는 도구/);
      }
    }
    assert.ok(mcpTools().every((t) => t.kind === 'read' || t.kind === 'write'));
    assert.equal(store.readTable('AgentProposals')[0].status, 'pending');
    assert.equal(tasksTitled(store, '교재 주문'), 0);
  });

  it('says approval happens in the app, in tool results, tool descriptions and server instructions', async () => {
    const { run } = setup();
    const queued = await queueTask(run, '교재 주문');
    assert.match(queued.status, /앱의 AI 비서에서 승인하면 반영됩니다/);
    listTools('proposal').filter((t) => WRITE_NAMES.includes(t.name)).forEach((t) => assert.doesNotMatch(t.description, /Claude에게 승인/, t.name));
    const res = await handleMcpRequest(rpc(INIT), { run, getMode: async () => 'proposal' });
    const init = await res.json();
    assert.match(init.result.instructions, /승인과 거절은 강사가 앱 화면에서만/);
    assert.doesNotMatch(init.result.instructions, /approve_proposals|reject_proposals/);
  });

  it('lists the connector\'s pending proposals read-only, in every mode', async () => {
    const { store, run } = setup();
    const queued = await queueTask(run, '교재 주문');
    LMS.createService(store).saveAgentTurn({
      message: '비서 일 만들어 줘', reply: '확인해 주세요.',
      calls: [{ tool: 'create_task', args: { due_date: '2026-09-20', kind: 'admin', title: '비서 일' } }]
    });
    for (const mode of ['read_only', 'proposal']) {
      const tool = listTools(mode).find((t) => t.name === 'list_pending_proposals');
      assert.equal(tool.annotations.readOnlyHint, true, mode);
      assert.match(tool.description, /앱 화면에서만/);
      const list = parse(await handleToolCall('list_pending_proposals', {}, { run, mode }));
      assert.equal(list.count, 1);
      assert.equal(list.proposals[0].proposal_id, queued.proposal_id);
      assert.ok(list.proposals[0].created_at);
      assert.equal(list.proposals[0].change, queued.change);
    }
  });

  it('records where a proposal came from; rows without source count as connector-made by title', async () => {
    const { store, run } = setup();
    const mcpId = (await queueTask(run, '커넥터 일')).proposal_id;
    const webId = LMS.createService(store).saveAgentTurn({
      message: '비서 일', reply: '확인해 주세요.',
      calls: [{ tool: 'create_task', args: { due_date: '2026-09-20', kind: 'admin', title: '비서 일' } }]
    }).message.proposal.proposal_id;
    const rows = store.readTable('AgentProposals');
    assert.equal(rows.find((p) => p.proposal_id === mcpId).source, 'mcp');
    assert.equal(rows.find((p) => p.proposal_id === webId).source, 'assistant');
    store.writeTable('AgentProposals', rows.map(({ source, ...rest }) => rest));
    const list = parse(await handleToolCall('list_pending_proposals', {}, { run, mode: 'proposal' }));
    assert.deepEqual(list.proposals.map((p) => p.proposal_id), [mcpId]);
  });

  it('the app applies and rejects proposals from both sources', async () => {
    const { store, run } = setup();
    const mcpId = (await queueTask(run, '커넥터 일')).proposal_id;
    const mcpId2 = (await queueTask(run, '커넥터 거절')).proposal_id;
    const applied = await apply(APP_SESSION, { proposal_ids: [mcpId] }, run);
    assert.deepEqual(applied.results.map((r) => [r.proposal_id, r.status, r.error]), [[mcpId, 'applied', '']]);
    assert.equal(tasksTitled(store, '커넥터 일'), 1);
    assert.equal((await reject(APP_SESSION, { proposal_id: mcpId2 }, run)).status, 'rejected');
    assert.equal(tasksTitled(store, '커넥터 거절'), 0);
  });
});
describe('mcp rate limit', () => {
  it('reads MCP_RATE_LIMIT_PER_HOUR with a default of 300', () => {
    assert.equal(MCP_RATE_LIMIT_DEFAULT, 300);
    assert.equal(mcpRateLimit(undefined), 300);
    assert.equal(mcpRateLimit(' '), 300);
    assert.equal(mcpRateLimit('20'), 20);
    assert.equal(mcpRateLimit('0'), 0);
    assert.equal(mcpRateLimit('-1'), 300);
    assert.equal(mcpRateLimit('abc'), 300);
  });

  it('counts every tool call per hour, apart from the assistant chat turns', async () => {
    const { store, hong, run } = setup();
    const T0 = Date.UTC(2026, 8, 14, 9);
    const opts = (now, mode = 'proposal') => ({ run, mode, rateLimit: 2, now });
    // Chat turns live in the same table but do not use up connector calls.
    LMS.createService(store).reserveAgentTurn(T0, 60);
    assert.equal((await handleToolCall('search_students', { query: '길동' }, opts(T0))).isError, undefined);
    const write = await handleToolCall('create_task', { due_date: '2026-09-20', kind: 'admin', title: '교재 주문' }, opts(T0 + 1000));
    assert.equal(write.isError, undefined, write.content[0].text);
    const limited = await handleToolCall('search_students', { query: '길동' }, opts(T0 + 2000));
    assert.equal(limited.isError, true);
    assert.match(limited.content[0].text, /한 시간에 도구를 2번까지 쓸 수 있습니다. 약 60분 뒤에/);
    const blockedWrite = await handleToolCall('create_task', { due_date: '2026-09-21', kind: 'admin', title: '두 번째' }, opts(T0 + 3000));
    assert.equal(blockedWrite.isError, true);
    assert.equal(store.readTable('AgentProposals').length, 1);
    // Unknown tools are refused before counting.
    assert.match((await handleToolCall('drop_tables', {}, opts(T0 + 4000))).content[0].text, /없는 도구/);
    const usage = store.readTable('AgentUsage');
    assert.equal(usage.filter((u) => u.kind === 'mcp').length, 2);
    assert.equal(usage.filter((u) => !u.kind).length, 1);
    // The window slides: an hour later the first call has expired.
    const later = await handleToolCall('get_student_profile', { student_id: hong.student_id }, opts(T0 + 60 * 60000 + 1));
    assert.equal(later.isError, undefined, later.content[0].text);
    // 0 turns the limit off.
    assert.equal((await handleToolCall('search_students', { query: '길동' }, { run, mode: 'proposal', rateLimit: 0, now: T0 + 5000 })).isError, undefined);
  });
});

describe('mcp over HTTP', () => {
  it('answers initialize and tools/list for the current mode', async () => {
    const { run } = setup();
    const init = await handleMcpRequest(rpc(INIT), { run, getMode: async () => 'read_only' });
    assert.equal(init.status, 200);
    const initBody = await init.json();
    assert.equal(initBody.id, 1);
    assert.equal(initBody.result.serverInfo.name, 'students-managing-system');
    assert.ok(initBody.result.capabilities.tools);

    const headers = { 'MCP-Protocol-Version': initBody.result.protocolVersion };
    const readOnly = await (await handleMcpRequest(rpc(LIST, headers), { run, getMode: async () => 'read_only' })).json();
    assert.deepEqual(readOnly.result.tools.map((t) => t.name), READ_NAMES);
    const proposal = await (await handleMcpRequest(rpc(LIST, headers), { run, getMode: async () => 'proposal' })).json();
    assert.deepEqual(proposal.result.tools.map((t) => t.name), [...READ_NAMES, ...WRITE_NAMES]);
  });

  it('runs tools/call', async () => {
    const { hong, run } = setup();
    const call = { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'search_students', arguments: { query: '길동' } } };
    const body = await (await handleMcpRequest(rpc(call), { run, getMode: async () => 'read_only' })).json();
    assert.equal(JSON.parse(body.result.content[0].text).students[0].student_id, hong.student_id);
  });
});

describe('/api/mcp route', () => {
  const routeP = import('../app/api/mcp/route.js');
  const sessionOf = ({ user, workspaceId }) => ({ uid: user.id, wid: workspaceId, ver: user.session_version });
  let admin;
  let teacher;

  before(async () => {
    admin = sessionOf(await bootstrapAdmin({ email: 'admin@test.local', password: 'admin-pass-1' }));
    const { token } = await createInvite({ email: 'teacher@test.local' });
    teacher = sessionOf(await acceptInvite(token, { password: 'teacher-pass-1' }));
  });

  async function accessToken(session = admin) {
    const ru = 'https://claude.ai/api/mcp/auth_callback';
    const { client } = registerClient({ redirect_uris: [ru] });
    const verifier = 'v'.repeat(43);
    const params = validateAuthorizeParams({
      client_id: client.client_id, redirect_uri: ru, response_type: 'code',
      code_challenge: pkceChallenge(verifier), code_challenge_method: 'S256'
    });
    const code = await issueAuthorizationCode(params, session);
    const { tokens } = await exchangeToken({ grant_type: 'authorization_code', code, code_verifier: verifier, client_id: client.client_id, redirect_uri: ru });
    return tokens.access_token;
  }

  const callTool = (name, args, id = 9) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });
  const searchStudents = async (res) => JSON.parse((await res.json()).result.content[0].text).students;

  function assertUnauthorized(res) {
    assert.equal(res.status, 401);
    assert.equal(res.headers.get('WWW-Authenticate'), 'Bearer resource_metadata="https://lms.test/.well-known/oauth-protected-resource"');
  }

  it('answers 401 with WWW-Authenticate for a missing, forged or expired token', async () => {
    const { POST, GET, DELETE } = await routeP;
    assertUnauthorized(await POST(rpc(LIST)));
    assertUnauthorized(await POST(rpc(LIST, { Authorization: 'Bearer nope' })));
    const forged = sign({ typ: 'access', ver: '0', exp: Math.floor(Date.now() / 1000) + 60 }, 'token').replace(/.$/, (c) => (c === 'A' ? 'B' : 'A'));
    assertUnauthorized(await POST(rpc(LIST, { Authorization: `Bearer ${forged}` })));
    const expired = sign({ typ: 'access', cid: 'c', ver: '0', exp: Math.floor(Date.now() / 1000) - 1 }, 'token');
    assertUnauthorized(await POST(rpc(LIST, { Authorization: `Bearer ${expired}` })));
    assertUnauthorized(await GET(new Request('https://lms.test/api/mcp')));
    assertUnauthorized(await DELETE(new Request('https://lms.test/api/mcp', { method: 'DELETE' })));
  });

  it('serves a valid token with the Settings mode, until the connection is cut', async () => {
    const { POST, GET } = await routeP;
    const token = await accessToken();
    const auth = { Authorization: `Bearer ${token}` };
    const first = await POST(rpc(LIST, auth));
    assert.equal(first.status, 200);
    assert.deepEqual((await first.json()).result.tools.map((t) => t.name), READ_NAMES);

    await withService(DEFAULT_WORKSPACE_ID, (api) => api.saveSettings({ mcp_write_mode: 'proposal' }));
    const second = await (await POST(rpc(LIST, auth))).json();
    assert.deepEqual(second.result.tools.map((t) => t.name), [...READ_NAMES, ...WRITE_NAMES]);
    assert.equal((await GET(new Request('https://lms.test/api/mcp', { headers: auth }))).status, 405);

    await withService(DEFAULT_WORKSPACE_ID, (api) => api.disconnectAllMcpConnections());
    assertUnauthorized(await POST(rpc(LIST, auth)));
  });

  it('runs tools only on the workspace in the token, noting the token user', async () => {
    const { POST } = await routeP;
    const student = { grade: '중2', parent_phone: '010-0000-0000', enrollment_date: '2026-03-01', status: '재원' };
    await withService(DEFAULT_WORKSPACE_ID, (api) => api.createStudent({ ...student, name: '관리자쪽학생' }));
    await withService(teacher.wid, (api) => {
      api.createStudent({ ...student, name: '강사쪽학생' });
      api.saveSettings({ mcp_write_mode: 'proposal' });
    });
    const teacherAuth = { Authorization: `Bearer ${await accessToken(teacher)}` };
    const adminAuth = { Authorization: `Bearer ${await accessToken(admin)}` };

    // Default real_name_ai off: MCP returns aliases; each token still sees only its own workspace.
    const teacherHit = await searchStudents(await POST(rpc(callTool('search_students', { query: '쪽학생' }), teacherAuth)));
    const adminHit = await searchStudents(await POST(rpc(callTool('search_students', { query: '쪽학생' }), adminAuth)));
    assert.equal(teacherHit.length, 1);
    assert.equal(adminHit.length, 1);
    assert.notEqual(teacherHit[0].student_id, adminHit[0].student_id);
    assert.match(teacherHit[0].name, /^S\d+$/);
    assert.match(adminHit[0].name, /^S\d+$/);
    assert.ok(!JSON.stringify([teacherHit, adminHit]).includes('강사쪽학생'));
    assert.ok(!JSON.stringify([teacherHit, adminHit]).includes('관리자쪽학생'));

    const pendingIn = (wid) => withService(wid, (api) => api.listPendingProposals().length);
    const adminBefore = await pendingIn(DEFAULT_WORKSPACE_ID);
    const write = await (await POST(rpc(callTool('create_task', { due_date: '2026-09-20', kind: 'admin', title: '교재 주문' }), teacherAuth))).json();
    assert.equal(write.result.isError, undefined, write.result.content[0].text);
    assert.equal(await pendingIn(teacher.wid), 1);
    assert.equal(await pendingIn(DEFAULT_WORKSPACE_ID), adminBefore);

    const verified = await verifyAccessToken(teacherAuth.Authorization.slice('Bearer '.length));
    assert.equal(verified.user.email, 'teacher@test.local');
    assert.equal(await tokenRunner(verified)((api) => api.listPendingProposals().length), 1);
  });

  it('records what Claude read through the connector under the person who connected it', async () => {
    const { POST } = await routeP;
    const { listAuditLogs } = require('../lib/store.js');
    const made = await withService(teacher.wid, (api) => api.createStudent({
      name: '열람기록학생', grade: '중2', parent_phone: '010-0000-0000', enrollment_date: '2026-03-01', status: '재원'
    }));
    const auth = { Authorization: `Bearer ${await accessToken(teacher)}`, 'x-forwarded-for': '203.0.113.7' };
    const viewsOf = async () => (await listAuditLogs(teacher.wid)).filter((r) => r.action === 'student.view' && r.target === made.student_id);
    assert.equal((await viewsOf()).length, 0);

    for (const [tool, expected, more] of [['get_student_profile', 1], ['get_student_lessons', 2], ['get_scores', 3], ['get_monthly_stats', 4, { month: '2026-09' }]]) {
      const res = await (await POST(rpc(callTool(tool, { student_id: made.student_id, ...more }), auth))).json();
      assert.equal(res.result.isError, undefined, `${tool}: ${res.result.content[0].text}`);
      const views = await viewsOf();
      assert.equal(views.length, expected, tool);
      assert.equal(views[0].actor_id, teacher.uid, tool);
    }
    // A list of students is not a view of one of them.
    await POST(rpc(callTool('search_students', { query: '열람기록' }), auth));
    assert.equal((await viewsOf()).length, 4);
    // The other workspace's log has nothing of it, and no row carries the name.
    const all = await listAuditLogs(teacher.wid);
    assert.ok(!JSON.stringify(all).includes('열람기록학생'));
    assert.ok(!(await listAuditLogs(DEFAULT_WORKSPACE_ID)).some((r) => r.target === made.student_id));
  });

  it('refuses the token of a disabled user', async () => {
    const { POST } = await routeP;
    const { token } = await createInvite({ email: 'gone@test.local' });
    const gone = sessionOf(await acceptInvite(token, { password: 'teacher-pass-1' }));
    const auth = { Authorization: `Bearer ${await accessToken(gone)}` };
    assert.equal((await POST(rpc(LIST, auth))).status, 200);
    await setUserDisabled(gone.uid, true);
    assertUnauthorized(await POST(rpc(LIST, auth)));
  });

  it('refuses a legacy token without uid/wid', async () => {
    const { POST } = await routeP;
    const ver = await withService(DEFAULT_WORKSPACE_ID, (api) => String(api.getSettings().mcp_token_version || '0'));
    const legacy = sign({ typ: 'access', cid: 'c', ver, sc: '', exp: Math.floor(Date.now() / 1000) + 60 }, 'token');
    assertUnauthorized(await POST(rpc(LIST, { Authorization: `Bearer ${legacy}` })));
  });

  it('records ai.send.mcp for each offered tools/call, including a batched request', async () => {
    const { POST } = await routeP;
    const token = await accessToken(teacher);
    const auth = { Authorization: `Bearer ${token}` };
    const mcpRows = async () => (await listAuditLogs(teacher.wid)).filter((r) => r.action === 'ai.send.mcp');
    const before = await mcpRows();

    const listed = await POST(rpc(LIST, auth));
    assert.equal(listed.status, 200);
    assert.equal((await mcpRows()).length, before.length, 'tools/list does not record ai.send.mcp');

    const query = '감사기록검색어';
    const single = await POST(rpc(callTool('search_students', { query }), auth));
    assert.equal(single.status, 200);
    const afterSingle = await mcpRows();
    assert.equal(afterSingle.length, before.length + 1);
    assert.equal(afterSingle[0].target, 'search_students');
    assert.equal(afterSingle[0].actor_id, teacher.uid);

    const batched = await POST(rpc([
      callTool('search_students', { query }, 11),
      callTool('list_classes', {}, 12)
    ], auth));
    assert.equal(batched.status, 200);
    const afterBatch = await mcpRows();
    assert.equal(afterBatch.length, afterSingle.length + 2);
    assert.deepEqual(afterBatch.slice(0, 2).map((r) => r.target).sort(), ['list_classes', 'search_students']);

    const unknown = await POST(rpc(callTool('drop_tables', {}, 13), auth));
    assert.equal((await unknown.json()).result.isError, true);
    assert.equal((await mcpRows()).length, afterBatch.length, 'unknown tools are not recorded');

    const logged = JSON.stringify(await mcpRows());
    assert.ok(!logged.includes(query), 'audit rows must not store tool arguments');
    assert.ok(!logged.includes('강사쪽학생'), 'audit rows must not store student names');
  });
});

describe('/api/oauth/register route', () => {
  const routeP = import('../app/api/oauth/register/route.js');
  const register = (body, ip) => new Request('https://lms.test/api/oauth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-real-ip': ip },
    body
  });

  it('counts a request against the limit before reading its body', async () => {
    const { POST } = await routeP;
    const { REGISTER_IP_MAX } = await import('../lib/login-limit.js');
    const ip = '203.0.113.7';
    for (let i = 0; i < REGISTER_IP_MAX; i++) {
      const res = await POST(register('not json', ip));
      assert.equal(res.status, 400);
      assert.equal((await res.json()).error, 'invalid_client_metadata');
    }
    const valid = JSON.stringify({ redirect_uris: ['https://claude.ai/api/mcp/auth_callback'] });
    const blocked = await POST(register(valid, ip));
    assert.equal(blocked.status, 429);
    assert.equal((await blocked.json()).error, 'too_many_requests');
    assert.ok(Number(blocked.headers.get('Retry-After')) >= 1);
    assert.equal((await POST(register(valid, '203.0.113.8'))).status, 201);
  });
});
