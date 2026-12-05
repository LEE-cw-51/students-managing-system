'use strict';

const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '..');
const originalCwd = process.cwd();
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lms-2fa-'));
process.chdir(dataDir);
process.env.LMS_STORE = 'file';
process.env.AUTH_SECRET = 'test-secret';
process.env.NODE_ENV = 'test';
delete process.env.REQUIRE_ADMIN_2FA;

const stubs = require('./next-stubs.js');
stubs.install();

const totpLib = require('../lib/totp.js');
const signing = require('../lib/signing.js');
const accounts = require('../lib/accounts.js');
const identity = require('../lib/identity.js');
const { createMemoryCounters, LOGIN_IP_MAX } = require('../lib/login-limit.js');

const { hotp, totp, matchTotp, base32Encode, base32Decode } = totpLib;

after(() => {
  process.chdir(originalCwd);
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const headers = (ip) => new Headers({ 'x-real-ip': ip });
const accountsFile = () => fs.readFileSync(path.join(dataDir, 'dev-server', 'accounts.json'), 'utf8');
const hasSession = () => stubs.jar.has(identity.SESSION_COOKIE);
// A 6-digit code that is not valid at `now` for `key` (none of the three accepted steps).
const wrongCode = (key, now) => {
  const valid = [-1, 0, 1].map((d) => totpLib.totp(key, now + d * 30000));
  return ['000000', '111111', '222222', '333333'].find((c) => !valid.includes(c));
};

// RFC 6238 appendix B, SHA-1 rows: the 20-byte ASCII seed "12345678901234567890", 8 digits.
const RFC_KEY = Buffer.from('12345678901234567890', 'ascii');
const RFC_VECTORS = [
  [59, '94287082'],
  [1111111109, '07081804'],
  [1111111111, '14050471'],
  [1234567890, '89005924'],
  [2000000000, '69279037'],
  [20000000000, '65353130']
];

describe('TOTP (RFC 6238)', () => {
  it('matches the RFC 6238 SHA-1 test vectors (8 digits)', () => {
    for (const [seconds, code] of RFC_VECTORS) assert.equal(totp(RFC_KEY, seconds * 1000, { digits: 8 }), code, `T=${seconds}`);
  });

  it('uses the last 6 of those digits by default (30 s steps, SHA-1)', () => {
    for (const [seconds, code] of RFC_VECTORS) assert.equal(totp(RFC_KEY, seconds * 1000), code.slice(-6), `T=${seconds}`);
    assert.equal(totpLib.totpStep(59 * 1000), 1);
    assert.equal(hotp(RFC_KEY, 1, { digits: 8 }), '94287082');
  });

  it('round-trips base32 and accepts the RFC seed as an app would get it', () => {
    const b32 = base32Encode(RFC_KEY);
    assert.equal(b32, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    assert.deepEqual(base32Decode(b32.toLowerCase().replace(/(.{4})/g, '$1 ')), RFC_KEY);
    assert.throws(() => base32Decode('ABC1'));
    assert.equal(totpLib.generateSecret().length, 32);
  });

  it('allows one step of drift and refuses a step already used (replay)', () => {
    const now = 1111111111 * 1000;
    const code = totp(RFC_KEY, now);
    const step = totpLib.totpStep(now);
    assert.equal(matchTotp(RFC_KEY, code, { now }), step);
    assert.equal(matchTotp(RFC_KEY, code, { now: now + 30000 }), step, 'previous step still accepted');
    assert.equal(matchTotp(RFC_KEY, code, { now: now + 90000 }), -1, 'too old');
    assert.equal(matchTotp(RFC_KEY, code, { now, lastStep: step }), -1, 'same step twice');
    assert.equal(matchTotp(RFC_KEY, '12345', { now }), -1);
    assert.equal(matchTotp(RFC_KEY, 'abcdef', { now }), -1);
  });

  it('builds an otpauth:// URI authenticator apps read', () => {
    const uri = new URL(totpLib.otpauthUri({ secret: 'JBSWY3DPEHPK3PXP', account: 't@x.kr' }));
    assert.equal(uri.protocol, 'otpauth:');
    assert.equal(uri.host, 'totp');
    assert.equal(uri.searchParams.get('secret'), 'JBSWY3DPEHPK3PXP');
    assert.equal(uri.searchParams.get('digits'), '6');
    assert.equal(uri.searchParams.get('period'), '30');
    assert.equal(uri.searchParams.get('algorithm'), 'SHA1');
    assert.match(decodeURIComponent(uri.pathname), /t@x\.kr$/);
  });

  it('makes distinct recovery codes and hashes them per user', () => {
    const codes = totpLib.generateRecoveryCodes();
    assert.equal(codes.length, 10);
    assert.equal(new Set(codes).size, 10);
    codes.forEach((c) => assert.match(c, /^[a-z2-9]{4}(-[a-z2-9]{4}){3}$/));
    const a = totpLib.hashRecoveryCode('u1', codes[0]);
    assert.equal(totpLib.hashRecoveryCode('u1', codes[0].toUpperCase().replace(/-/g, ' ')), a, 'case, dashes, spaces ignored');
    assert.notEqual(totpLib.hashRecoveryCode('u2', codes[0]), a);
  });
});

describe('sealed secrets', () => {
  it('encrypts with an AUTH_SECRET-derived key and refuses tampering or another secret', () => {
    const sealed = signing.seal('JBSWY3DPEHPK3PXP', 'totp');
    assert.doesNotMatch(sealed, /JBSWY3DPEHPK3PXP/);
    assert.notEqual(signing.seal('JBSWY3DPEHPK3PXP', 'totp'), sealed, 'random IV');
    assert.equal(signing.unseal(sealed, 'totp'), 'JBSWY3DPEHPK3PXP');
    const parts = sealed.split('.');
    const flipped = Buffer.from(parts[2], 'base64url');
    flipped[0] ^= 1;
    assert.equal(signing.unseal([parts[0], parts[1], flipped.toString('base64url'), parts[3]].join('.'), 'totp'), null);
    assert.equal(signing.unseal('garbage', 'totp'), null);
    assert.throws(() => signing.seal('x', 'session'), /암호화 용도/);
    process.env.AUTH_SECRET = 'other-secret';
    try {
      assert.equal(signing.unseal(sealed, 'totp'), null);
    } finally {
      process.env.AUTH_SECRET = 'test-secret';
    }
  });
});

describe('2FA accounts and login', () => {
  let owner;
  let teacher;
  let teacherKey;
  const T0 = Date.now();
  const at = (i) => T0 + i * 30000;

  before(async () => {
    owner = (await accounts.bootstrapAdmin({ email: 'owner@test.local', password: 'owner-pass-1' })).user;
    const { token } = await accounts.createInvite({ email: 'teacher@test.local', createdBy: owner.id });
    teacher = (await accounts.acceptInvite(token, { password: 'teacher-pass-1' })).user;
  });

  beforeEach(() => {
    stubs.jar.clear();
    delete process.env.REQUIRE_ADMIN_2FA;
  });

  it('enables 2FA only with a code from the new secret, storing the secret sealed', async () => {
    const { secret, uri } = await accounts.beginTwoFactor(teacher.id);
    assert.match(uri, /^otpauth:\/\/totp\//);
    teacherKey = base32Decode(secret);
    assert.equal(await accounts.enableTwoFactor(teacher.id, wrongCode(teacherKey, at(0)), { now: at(0) }), null);
    assert.equal((await accounts.twoFactorStatus(teacher.id)).enabled, false);
    const on = await accounts.enableTwoFactor(teacher.id, totp(teacherKey, at(0)), { now: at(0) });
    assert.equal(on.user.two_factor, true);
    assert.equal(on.recoveryCodes.length, 10);
    const stored = accountsFile();
    assert.doesNotMatch(stored, new RegExp(secret), 'secret not in plaintext');
    on.recoveryCodes.forEach((c) => assert.doesNotMatch(stored, new RegExp(c), 'recovery code not in plaintext'));
    assert.deepEqual(await accounts.twoFactorStatus(teacher.id), { enabled: true, required: false, recovery_left: 10 });
    teacher.recoveryCodes = on.recoveryCodes;
  });

  it('accepts a TOTP code once (replay within the same window is refused)', async () => {
    const code = totp(teacherKey, at(1));
    assert.equal((await accounts.verifySecondFactor(teacher.id, code, { now: at(1) })).method, 'totp');
    assert.equal(await accounts.verifySecondFactor(teacher.id, code, { now: at(1) }), null, 'same code again');
    assert.equal(await accounts.verifySecondFactor(teacher.id, totp(teacherKey, at(0)), { now: at(1) }), null, 'older step after a newer one');
  });

  it('uses each recovery code once', async () => {
    const [code] = teacher.recoveryCodes;
    const first = await accounts.verifySecondFactor(teacher.id, code.toUpperCase());
    assert.equal(first.method, 'recovery');
    assert.equal(first.recoveryLeft, 9);
    assert.equal(await accounts.verifySecondFactor(teacher.id, code), null);
    assert.equal((await accounts.twoFactorStatus(teacher.id)).recovery_left, 9);
    assert.equal(await accounts.verifySecondFactor(teacher.id, 'aaaa-bbbb-cccc-dddd'), null);
  });

  it('does not start a session after the password alone', async () => {
    const counters = createMemoryCounters();
    const r = await identity.authenticateBrowser({ email: 'teacher@test.local', password: 'teacher-pass-1', headers: headers('198.51.100.1') }, { counters });
    assert.deepEqual(r, { ok: false, reason: 'second_factor', step: 'verify' });
    assert.equal(hasSession(), false);
    assert.equal(await identity.getSession(), null);
    assert.ok(stubs.jar.has(identity.PENDING_COOKIE));
    // The pending value is not a session cookie.
    stubs.jar.set(identity.SESSION_COOKIE, stubs.jar.get(identity.PENDING_COOKIE));
    assert.equal(await identity.getSession(), null);
  });

  it('does not create a session for a wrong, replayed or missing second factor', async () => {
    const counters = createMemoryCounters();
    const ip = '198.51.100.2';
    await identity.authenticateBrowser({ email: 'teacher@test.local', password: 'teacher-pass-1', headers: headers(ip) }, { counters });
    const wrong = await identity.verifyBrowserSecondFactor({ code: wrongCode(teacherKey, at(2)), headers: headers(ip) }, { counters, now: at(2) });
    assert.equal(wrong.reason, 'bad_code');
    const replay = await identity.verifyBrowserSecondFactor({ code: totp(teacherKey, at(1)), headers: headers(ip) }, { counters, now: at(1) });
    assert.equal(replay.reason, 'bad_code');
    assert.equal(hasSession(), false);
    stubs.jar.clear();
    const none = await identity.verifyBrowserSecondFactor({ code: totp(teacherKey, at(3)), headers: headers(ip) }, { counters, now: at(3) });
    assert.equal(none.reason, 'expired', 'no pending sign-in, no session even with a good code');
    assert.equal(hasSession(), false);
  });

  it('finishes the login with a valid code, then clears the pending sign-in', async () => {
    const counters = createMemoryCounters();
    const ip = '198.51.100.3';
    await identity.authenticateBrowser({ email: 'teacher@test.local', password: 'teacher-pass-1', headers: headers(ip) }, { counters });
    const ok = await identity.verifyBrowserSecondFactor({ code: totp(teacherKey, at(4)), headers: headers(ip) }, { counters, now: at(4) });
    assert.equal(ok.ok, true);
    assert.equal((await identity.getSession()).email, 'teacher@test.local');
    assert.equal(stubs.jar.has(identity.PENDING_COOKIE), false);
  });

  it('counts code attempts toward the same login limits as passwords', async () => {
    const counters = createMemoryCounters();
    const ip = '198.51.100.4';
    await identity.authenticateBrowser({ email: 'teacher@test.local', password: 'teacher-pass-1', headers: headers(ip) }, { counters });
    for (let i = 1; i < LOGIN_IP_MAX; i += 1) {
      assert.equal((await identity.verifyBrowserSecondFactor({ code: 'zzzz-zzzz-zzzz-zzzz', headers: headers(ip) }, { counters, now: at(5) })).reason, 'bad_code');
    }
    const blocked = await identity.verifyBrowserSecondFactor({ code: totp(teacherKey, at(5)), headers: headers(ip) }, { counters, now: at(5) });
    assert.equal(blocked.reason, 'limited', 'password try + wrong codes fill the IP bucket');
    assert.equal(hasSession(), false);
    const pw = await identity.authenticateBrowser({ email: 'teacher@test.local', password: 'teacher-pass-1', headers: headers(ip) }, { counters });
    assert.equal(pw.reason, 'limited');
  });

  it('voids the pending sign-in when the password changes meanwhile', async () => {
    const counters = createMemoryCounters();
    const ip = '198.51.100.5';
    await identity.authenticateBrowser({ email: 'teacher@test.local', password: 'teacher-pass-1', headers: headers(ip) }, { counters });
    await accounts.setPassword(teacher.id, 'teacher-pass-2');
    const r = await identity.verifyBrowserSecondFactor({ code: totp(teacherKey, at(6)), headers: headers(ip) }, { counters, now: at(6) });
    assert.equal(r.reason, 'expired');
    assert.equal(hasSession(), false);
  });

  it('does not let a password reset link skip 2FA', async () => {
    const { token } = await accounts.createPasswordReset({ userId: teacher.id, createdBy: owner.id });
    const r = await identity.acceptInviteAndSignIn(token, { password: 'teacher-pass-3' }, headers('198.51.100.6'), { counters: createMemoryCounters() });
    assert.equal(r.ok, true);
    assert.equal(r.secondFactor, 'verify');
    assert.equal(hasSession(), false);
    assert.ok(stubs.jar.has(identity.PENDING_COOKIE));
  });

  it('lets an admin sign in without 2FA while REQUIRE_ADMIN_2FA is off', async () => {
    const r = await identity.authenticateBrowser({ email: 'owner@test.local', password: 'owner-pass-1', headers: headers('198.51.100.7') }, { counters: createMemoryCounters() });
    assert.equal(r.ok, true);
    assert.equal(hasSession(), true);
  });

  it('with REQUIRE_ADMIN_2FA on, an admin must set up 2FA before the session starts', async () => {
    process.env.REQUIRE_ADMIN_2FA = '1';
    const counters = createMemoryCounters();
    const ip = '198.51.100.8';
    const r = await identity.authenticateBrowser({ email: 'owner@test.local', password: 'owner-pass-1', headers: headers(ip) }, { counters });
    assert.deepEqual(r, { ok: false, reason: 'second_factor', step: 'enroll' });
    assert.equal(hasSession(), false);
    const setup = await identity.beginBrowserEnrollment();
    assert.equal(setup.ok, true);
    assert.equal((await identity.beginBrowserEnrollment()).secret, setup.secret, 'same secret on reload');
    const key = base32Decode(setup.secret);
    assert.equal((await identity.verifyBrowserSecondFactor({ code: 'nope', headers: headers(ip) }, { counters, now: at(0) })).reason, 'bad_code');
    assert.equal(hasSession(), false);
    const ok = await identity.verifyBrowserSecondFactor({ code: totp(key, at(0)), headers: headers(ip) }, { counters, now: at(0) });
    assert.equal(ok.ok, true);
    assert.equal(ok.recoveryCodes.length, 10);
    assert.equal((await identity.getSession()).email, 'owner@test.local');
    assert.deepEqual(await accounts.twoFactorStatus(owner.id), { enabled: true, required: true, recovery_left: 10 });
    await assert.rejects(accounts.disableTwoFactor(owner.id, { self: true }), { code: 'TWO_FACTOR_REQUIRED' });
  });

  it('lets an admin clear another user\'s 2FA, but not their own that way', async () => {
    await assert.rejects(accounts.disableTwoFactor(owner.id, { actorId: owner.id }), { expose: true });
    const off = await accounts.disableTwoFactor(teacher.id, { actorId: owner.id });
    assert.equal(off.two_factor, false);
    const r = await identity.authenticateBrowser({ email: 'teacher@test.local', password: 'teacher-pass-3', headers: headers('198.51.100.9') }, { counters: createMemoryCounters() });
    assert.equal(r.ok, true, 'teachers are not forced into 2FA by the admin flag');
  });
});

describe('2FA routes', () => {
  const ORIGIN = 'https://lms.test';
  const post = (url, body) => new Request(ORIGIN + url, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN }, body: JSON.stringify(body)
  });

  it('refuse callers without a session or a pending sign-in', async () => {
    stubs.jar.clear();
    const account = await import('../app/api/account/two-factor/route.js');
    const login = await import('../app/api/login/two-factor/route.js');
    const admin = await import('../app/api/admin/users/[id]/two-factor/route.js');
    assert.equal((await account.GET()).status, 401);
    assert.equal((await account.POST(post('/api/account/two-factor', { action: 'setup' }))).status, 401);
    const expired = await login.POST(post('/api/login/two-factor', { code: '123456' }));
    assert.equal(expired.status, 401);
    assert.equal((await expired.json()).code, 'EXPIRED');
    assert.equal((await login.POST(post('/api/login/two-factor', { action: 'setup' }))).status, 401);
    const id = '11111111-1111-4111-8111-111111111111';
    assert.equal((await admin.POST(post(`/api/admin/users/${id}/two-factor`, {}), { params: Promise.resolve({ id }) })).status, 401);
    assert.equal(hasSession(), false);
  });
});

describe('2FA migration', () => {
  it('adds every totp_ column lib/accounts.js writes, idempotently', () => {
    const sql = fs.readFileSync(path.join(root, accounts.TWO_FACTOR_MIGRATION), 'utf8').replace(/--[^\n]*/g, '');
    const src = fs.readFileSync(path.join(root, 'lib/accounts.js'), 'utf8');
    const used = new Set(src.match(/\btotp_[a-z_]+\b/g));
    assert.ok(used.size >= 5);
    for (const col of used) assert.match(sql, new RegExp(`add column if not exists ${col} `), col);
    assert.doesNotMatch(sql, /add column (?!if not exists)/);
  });
});
