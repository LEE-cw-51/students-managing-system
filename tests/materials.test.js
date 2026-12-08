'use strict';

// 수업 자료: catalog checks, and who may open them.
// Runs on the dev file store; GitHub is a fake fetch.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Must run before lib/store.js is loaded.
const originalCwd = process.cwd();
const originalFetch = global.fetch;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lms-materials-'));
process.chdir(dataDir);
process.env.LMS_STORE = 'file';
process.env.AUTH_SECRET = 'test-secret';
process.env.NODE_ENV = 'test';
process.env.MATERIALS_GITHUB_TOKEN = 'test-token';
process.env.MATERIALS_REPO = 'someone/materials';

const stubs = require('./next-stubs.js');
stubs.install();

const { bootstrapAdmin, createInvite, acceptInvite } = require('../lib/accounts.js');
const { SESSION_COOKIE } = require('../lib/auth.js');
const { sign } = require('../lib/signing.js');
const materials = require('../lib/materials.js');

const ORIGIN = 'https://lms.test';
const SHA = 'a'.repeat(40);
const DOC_ID = 'm0123456789ab';
const CATALOG = {
  version: 1,
  documents: [{
    id: DOC_ID, school: '신평중', grade: '중2', year: 2026, semester: 2, exam: '기말', kind: '모의고사',
    title: '신평중 2-2 모의고사 1회', folder: '2026_신평중/1회',
    files: [{ key: 'paper', role: 'paper', label: '시험지', path: '2026_신평중/1회/out/시험지.pdf' }],
    questions: [{ no: 1 }, { no: 2 }, { no: 3 }]
  }]
};

const requested = [];
global.fetch = async (url, options) => {
  requested.push({ url: String(url), auth: options.headers.Authorization });
  if (String(url).endsWith('/commits/HEAD')) return new Response(SHA);
  if (String(url).includes('/contents/catalog.json')) return new Response(JSON.stringify(CATALOG));
  return new Response('%PDF-test');
};

let owner; // the workspace the materials belong to
let other;

function signIn(session) {
  stubs.jar.clear();
  if (session) stubs.jar.set(SESSION_COOKIE, sign({ uid: session.uid, wid: session.wid, ver: session.ver, at: Date.now() }, 'session'));
}

const sessionOf = ({ user, workspaceId }) => ({ uid: user.id, wid: workspaceId, ver: user.session_version });

before(async () => {
  const admin = await bootstrapAdmin({ email: 'owner@lms.test', password: 'password-for-test-1', name: '원장' });
  owner = sessionOf(admin);
  const invite = await createInvite({ email: 'other@lms.test', name: '다른강사', createdBy: admin.user.id });
  other = sessionOf(await acceptInvite(invite.token, { password: 'password-for-test-2', name: '다른강사' }));
  process.env.MATERIALS_WORKSPACE_ID = owner.wid;
});

after(() => {
  global.fetch = originalFetch;
  materials.clearMaterialsCache();
  process.chdir(originalCwd);
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const get = async (route, query = '') => {
  const { GET } = await import(`../app/api/materials/${route}/route.js`);
  return GET(new Request(`${ORIGIN}/api/materials/${route}${query}`));
};

describe('material catalog', () => {
  const parse = (change) => materials.parseCatalog(JSON.stringify(change(structuredClone(CATALOG))));

  it('rejects another version and paths that are not a PDF inside the repository', () => {
    assert.throws(() => parse((c) => ({ ...c, version: 2 })), /형식/);
    assert.throws(() => parse((c) => { c.documents[0].files[0].path = '../secret.pdf'; return c; }), /올바르지/);
    assert.throws(() => parse((c) => { c.documents[0].files[0].path = 'a/원고.md'; return c; }), /올바르지/);
    assert.throws(() => materials.parseCatalog('not json'), /형식/);
  });
});

describe('material routes', () => {
  it('need a signed-in user', async () => {
    signIn(null);
    assert.equal((await get('catalog')).status, 401);
    assert.equal((await get('file', `?doc=${DOC_ID}&file=paper`)).status, 401);
  });

  it('are off, without calling GitHub, when the token is not set', async () => {
    signIn(owner);
    const count = requested.length;
    const token = process.env.MATERIALS_GITHUB_TOKEN;
    delete process.env.MATERIALS_GITHUB_TOKEN;
    try {
      assert.deepEqual((await (await get('catalog')).json()).data, { enabled: false });
      assert.equal((await get('file', `?doc=${DOC_ID}&file=paper`)).status, 404);
    } finally {
      process.env.MATERIALS_GITHUB_TOKEN = token;
    }
    assert.equal(requested.length, count);
  });

  it('show another workspace nothing and never call GitHub for it', async () => {
    signIn(other);
    const count = requested.length;
    assert.deepEqual((await (await get('catalog')).json()).data, { enabled: false });
    assert.equal((await get('file', `?doc=${DOC_ID}&file=paper`)).status, 404);
    assert.equal(requested.length, count);
  });

  it('give the owner the list without repository paths or question details', async () => {
    signIn(owner);
    const { data } = await (await get('catalog')).json();
    assert.equal(data.enabled, true);
    assert.equal(data.documents[0].files[0].path, undefined);
    assert.equal(data.documents[0].folder, undefined);
    assert.equal(data.documents[0].questions, undefined);
    assert.equal(data.documents[0].question_count, 3);
    assert.ok(requested.every((r) => r.auth === 'Bearer test-token'));
  });

  it('open only files the catalog names', async () => {
    signIn(owner);
    const res = await get('file', `?doc=${DOC_ID}&file=paper`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'application/pdf');
    assert.match(res.headers.get('content-disposition'), /^inline;/);
    assert.equal(await res.text(), '%PDF-test');
    assert.ok(requested.at(-1).url.includes(`/out/${encodeURIComponent('시험지.pdf')}?ref=${SHA}`));
    assert.equal((await get('file', `?doc=${DOC_ID}&file=teacher`)).status, 404);
    assert.equal((await get('file', '?doc=../../x&file=paper')).status, 404);
  });
});
