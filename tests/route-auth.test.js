'use strict';

/**
 * Every route under app/ either refuses a request that carries no login, or is on the short list
 * below of routes that are meant to be reached without one. A new route that forgets the check
 * fails here; so does a new open route nobody listed.
 */
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const root = path.join(__dirname, '..');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lms-route-auth-'));
process.chdir(dataDir);
process.env.LMS_STORE = 'file';
process.env.AUTH_SECRET = 'test-secret';
process.env.NODE_ENV = 'test';

const stubs = require('./next-stubs.js');
stubs.install();

after(() => {
  process.chdir(root);
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const ORIGIN = 'https://lms.test';
const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];

// Routes anyone may call, and why. Everything else must answer 401 without a login.
const OPEN_ROUTES = {
  '/api/login': 'signing in',
  '/api/login/two-factor': 'second step of signing in (holds its own short-lived ticket)',
  '/api/logout': 'clears the cookie; nothing to protect',
  '/api/invite': 'accepting an invite: the invite token is the credential',
  '/api/oauth/register': 'OAuth client registration for the Claude connector (public by the spec)',
  '/api/oauth/token': 'OAuth token exchange: the code or refresh token is the credential',
  '/.well-known/oauth-authorization-server': 'OAuth discovery document',
  '/.well-known/oauth-authorization-server/[...path]': 'OAuth discovery document',
  '/.well-known/oauth-protected-resource': 'OAuth discovery document',
  '/.well-known/oauth-protected-resource/[...path]': 'OAuth discovery document'
};

function routeFiles(dir = path.join(root, 'app'), out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) routeFiles(full, out);
    else if (/^route\.(js|jsx|mjs|cjs|ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out.sort();
}

/** app/api/admin/users/[id]/reset/route.js → '/api/admin/users/[id]/reset' (route groups dropped). */
function patternOf(file) {
  const parts = path.relative(path.join(root, 'app'), path.dirname(file)).split(path.sep);
  return '/' + parts.filter((p) => p && !/^\(.*\)$/.test(p)).join('/');
}

function sample(pattern) {
  const params = {};
  const url = pattern.replace(/\[(\.\.\.)?([^\]]+)\]/g, (m, rest, name) => {
    params[name] = rest ? ['x'] : name === 'name' ? 'getStudentList' : 'x';
    return rest ? 'x' : params[name];
  });
  return { url, params };
}

function request(url, method, headers = {}) {
  const body = method === 'GET' || method === 'HEAD' ? undefined : '{}';
  return new Request(ORIGIN + url, { method, headers: { 'Content-Type': 'application/json', Origin: ORIGIN, ...headers }, body });
}

const files = routeFiles();
const patterns = files.map(patternOf);

describe('routes and login', () => {
  it('finds the routes', () => {
    assert.ok(files.length >= 20, `only ${files.length} route files found`);
    assert.ok(patterns.includes('/api/[name]'));
  });

  it('every route answers 401 without a login, unless it is on the open list', async () => {
    const unprotected = [];
    for (const file of files) {
      const pattern = patternOf(file);
      if (Object.prototype.hasOwnProperty.call(OPEN_ROUTES, pattern)) continue;
      const mod = await import(pathToFileURL(file).href);
      const handlers = METHODS.filter((m) => typeof mod[m] === 'function');
      assert.ok(handlers.length, `${pattern} exports no handler`);
      for (const method of handlers) {
        stubs.jar.clear();
        const { url, params } = sample(pattern);
        const res = await mod[method](request(url, method), { params: Promise.resolve(params) });
        if (res.status !== 401) unprotected.push(`${method} ${pattern} → ${res.status}`);
      }
    }
    assert.deepEqual(unprotected, []);
  });

  it('a forged or stale session cookie is no login either', async () => {
    const { SESSION_COOKIE } = require('../lib/auth.js');
    const { sign } = require('../lib/signing.js');
    const cookies = {
      garbage: 'not-a-session',
      'signed for another purpose': sign({ uid: 'u', wid: 'w', ver: 1, at: Date.now() }, 'token'),
      'user that does not exist': sign({ uid: '00000000-0000-0000-0000-00000000dead', wid: '00000000-0000-0000-0000-000000000001', ver: 1, at: Date.now() }, 'session')
    };
    for (const [what, value] of Object.entries(cookies)) {
      for (const file of files) {
        const pattern = patternOf(file);
        if (Object.prototype.hasOwnProperty.call(OPEN_ROUTES, pattern) || pattern === '/api/mcp') continue;
        const mod = await import(pathToFileURL(file).href);
        for (const method of METHODS.filter((m) => typeof mod[m] === 'function')) {
          stubs.jar.clear();
          stubs.jar.set(SESSION_COOKIE, value);
          const { url, params } = sample(pattern);
          const res = await mod[method](request(url, method), { params: Promise.resolve(params) });
          assert.equal(res.status, 401, `${what}: ${method} ${pattern}`);
        }
      }
    }
    stubs.jar.clear();
  });

  it('the only server action is the connector consent form, and it checks the login itself', () => {
    const withAction = [];
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.js$/.test(entry.name) && /['"]use server['"]/.test(fs.readFileSync(full, 'utf8'))) withAction.push(path.relative(root, full));
      }
    };
    ['app', 'components', 'lib'].forEach((d) => walk(path.join(root, d)));
    assert.deepEqual(withAction, [path.join('app', 'oauth', 'authorize', 'page.js')]);
    // A server action is reachable by POST without rendering the page, so the page's own check does not cover it.
    const src = fs.readFileSync(path.join(root, withAction[0]), 'utf8');
    assert.equal(src.split(/['"]use server['"]/).length - 1, 1, 'a second server action needs its own check here');
    const action = src.slice(src.indexOf("'use server'"), src.indexOf('function Shell'));
    assert.match(action, /const session = await getSession\(\);\s+if \(!session\) redirect\(/);
    assert.ok(action.indexOf('getSession()') < action.indexOf('issueAuthorizationCode('), 'login is checked before a code is issued');
  });

  it('the open list names only routes that exist', () => {
    Object.keys(OPEN_ROUTES).forEach((pattern) => assert.ok(patterns.includes(pattern), `${pattern} is listed as open but has no route file`));
  });

  it('the request proxy lets through exactly the open routes and the connector, which checks its own token', async () => {
    const { proxy } = await import(pathToFileURL(path.join(root, 'proxy.js')).href);
    const { NextRequest } = await import('next/server.js');
    for (const pattern of patterns) {
      const { url } = sample(pattern);
      const res = proxy(new NextRequest(ORIGIN + url));
      const open = Object.prototype.hasOwnProperty.call(OPEN_ROUTES, pattern) || pattern === '/api/mcp';
      // /api/logout has nothing to protect; the proxy still asks for a cookie there, which is fine.
      if (pattern === '/api/logout') continue;
      assert.equal(res.status === 401, !open, `${pattern}: proxy answered ${res.status}`);
    }
  });
});
