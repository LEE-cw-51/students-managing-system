/**
 * Browser / request identity for 계정과 로그인.
 *
 * One “can this browser sign in?” and “who is this APP_SESSION request?” path:
 * session cookie verify, session_version / token_version, device cookie, login-limit buckets,
 * and sign-in completion. Routes stay thin adapters. Password rows stay in accounts.js;
 * HMAC stays in signing.js; OAuth connector tokens stay in oauth.js and use loadGrantUser here
 * for the same user/version checks the session path uses via loadSessionUser / getSession.
 */
import {
  acceptInvite,
  authenticate,
  beginTwoFactor,
  enableTwoFactor,
  getUser,
  loadGrantUser,
  loadSessionUser,
  secondFactorStep,
  verifySecondFactor
} from './accounts.js';
import {
  SESSION_MAX_AGE,
  sessionFresh,
  getSession,
  serviceFor,
  setSession,
  clearSession,
  DEVICE_COOKIE,
  deviceToken,
  deviceTokenFor,
  deviceIdFor,
  rememberDevice,
  knownDevice,
  completeSignIn,
  PENDING_COOKIE,
  setPendingSignIn,
  readPendingSignIn,
  clearPendingSignIn,
  SESSION_COOKIE,
  hasSessionCookie
} from './auth.js';
import {
  clientIp,
  reserveLoginAttempt,
  clearLoginAttempts,
  loginLimitMessage,
  reserveInviteAttempt
} from './login-limit.js';

export {
  SESSION_MAX_AGE,
  sessionFresh,
  getSession,
  serviceFor,
  setSession,
  clearSession,
  DEVICE_COOKIE,
  deviceToken,
  deviceTokenFor,
  deviceIdFor,
  rememberDevice,
  knownDevice,
  completeSignIn,
  PENDING_COOKIE,
  readPendingSignIn,
  SESSION_COOKIE,
  hasSessionCookie,
  loadSessionUser,
  loadGrantUser,
  clientIp,
  loginLimitMessage,
  reserveLoginAttempt,
  clearLoginAttempts,
  reserveInviteAttempt
};

/**
 * Password login for this browser: known-device bucket selection, attempt reserve/clear,
 * account authenticate, then completeSignIn (session + device cookie). When the account needs a
 * second factor (secondFactorStep), no session starts: a pending sign-in cookie is set instead and
 * the attempt stays counted until verifyBrowserSecondFactor finishes the login.
 * options: { counters, now, ipMax, emailMax, deviceMax, globalMax } (tests; forwarded to login-limit).
 * Returns { ok: true } | { ok: false, reason: 'bad_credentials'|'limited'|'error', retryAfterMs? }
 * | { ok: false, reason: 'second_factor', step: 'verify'|'enroll' }.
 */
export async function authenticateBrowser({ email, password, headers }, options = {}) {
  const ip = clientIp(headers);
  const device = await knownDevice(email);
  const limitOpts = { device, ...options };
  let gate;
  try {
    gate = await reserveLoginAttempt(ip, email, limitOpts);
  } catch (e) {
    // Attempt could not be counted (no lms.login_attempts, database down): refuse, do not skip the limit.
    console.error('login limit failed', e);
    return { ok: false, reason: 'error' };
  }
  if (!gate.ok) return { ok: false, reason: 'limited', retryAfterMs: gate.retryAfterMs };

  let result;
  try {
    result = await authenticate(email, password);
  } catch (e) {
    console.error('login failed', e);
    return { ok: false, reason: 'error' };
  }
  if (!result) return { ok: false, reason: 'bad_credentials' };

  const step = secondFactorStep(result.user);
  try {
    if (step) {
      await setPendingSignIn(result.user, result.workspaceId, step);
      return { ok: false, reason: 'second_factor', step };
    }
    await clearLoginAttempts(ip, email, limitOpts);
    await completeSignIn(result.user, result.workspaceId);
  } catch (e) {
    console.error('login failed after password check', e);
    return { ok: false, reason: 'error' };
  }
  return { ok: true, user: result.user, workspaceId: result.workspaceId };
}

/** The pending sign-in on this browser with its user, while the account is unchanged since; else null. */
async function pendingSignIn() {
  const pending = await readPendingSignIn();
  if (!pending) return null;
  const user = await getUser(pending.uid);
  if (!user || user.disabled || user.session_version !== pending.sv || user.token_version !== pending.uv) return null;
  if (secondFactorStep(user) !== pending.step) return null;
  return { pending, user };
}

/**
 * Login enrollment (an admin without 2FA while REQUIRE_ADMIN_2FA is on): the secret to put in an
 * authenticator app, for the pending sign-in on this browser. The same secret on a reload.
 * Returns { ok: true, secret, uri } | { ok: false, reason: 'expired'|'invalid'|'error', message? }.
 */
export async function beginBrowserEnrollment() {
  try {
    const found = await pendingSignIn();
    if (!found || found.pending.step !== 'enroll') return { ok: false, reason: 'expired' };
    const { secret, uri } = await beginTwoFactor(found.user.id, { reuse: true });
    return { ok: true, secret, uri };
  } catch (e) {
    if (e && e.expose) return { ok: false, reason: 'invalid', message: e.message };
    console.error('2fa enrollment failed', e);
    return { ok: false, reason: 'error' };
  }
}

/**
 * Second login step: the TOTP or recovery code (or, for 'enroll', the first code from the new secret)
 * for the pending sign-in on this browser. Each code counts as a login attempt in the same buckets
 * as the password; only a correct code clears them and starts the session (completeSignIn).
 * options: as for authenticateBrowser; options.now also sets the TOTP clock (tests).
 * Returns { ok: true, user, workspaceId, recoveryCodes?, recoveryLeft? }
 * | { ok: false, reason: 'expired'|'bad_code'|'limited'|'invalid'|'error', retryAfterMs?, message? }.
 */
export async function verifyBrowserSecondFactor({ code, headers }, options = {}) {
  let found;
  try {
    found = await pendingSignIn();
  } catch (e) {
    console.error('2fa login failed', e);
    return { ok: false, reason: 'error' };
  }
  if (!found) {
    await clearPendingSignIn().catch(() => {});
    return { ok: false, reason: 'expired' };
  }
  const { pending, user } = found;
  const ip = clientIp(headers);
  const device = await knownDevice(user.email);
  const limitOpts = { device, ...options };
  let gate;
  try {
    gate = await reserveLoginAttempt(ip, user.email, limitOpts);
  } catch (e) {
    console.error('login limit failed', e);
    return { ok: false, reason: 'error' };
  }
  if (!gate.ok) return { ok: false, reason: 'limited', retryAfterMs: gate.retryAfterMs };

  const now = options.now ?? Date.now();
  let result;
  try {
    result = pending.step === 'enroll'
      ? await enableTwoFactor(user.id, code, { now })
      : await verifySecondFactor(user.id, code, { now });
  } catch (e) {
    if (e && e.expose) return { ok: false, reason: 'invalid', message: e.message };
    console.error('2fa login failed', e);
    return { ok: false, reason: 'error' };
  }
  if (!result) return { ok: false, reason: 'bad_code' };

  try {
    await clearLoginAttempts(ip, user.email, limitOpts);
    await clearPendingSignIn();
    await completeSignIn(result.user, pending.wid);
  } catch (e) {
    console.error('login failed after 2fa check', e);
    return { ok: false, reason: 'error' };
  }
  return { ok: true, user: result.user, workspaceId: pending.wid, recoveryCodes: result.recoveryCodes, recoveryLeft: result.recoveryLeft };
}

/**
 * Invite / password-reset link acceptance for this browser: invite attempt bucket, acceptInvite,
 * then completeSignIn. A link does not replace 2FA: when the account needs a second factor, a pending
 * sign-in is set instead (secondFactor names the step). Form mismatches stay in the route.
 * options: { counters, now, ipMax, globalMax, hash } (tests).
 * Returns { ok: true, user, workspaceId, secondFactor? } | { ok: false, reason: 'limited'|'weak'|'taken'|'invalid'|'server' }.
 */
export async function acceptInviteAndSignIn(token, { password, name } = {}, headers, options = {}) {
  const { hash, ...limitOpts } = options;
  try {
    if (!(await reserveInviteAttempt(clientIp(headers), limitOpts)).ok) {
      return { ok: false, reason: 'limited' };
    }
    const acceptOpts = hash ? { hash } : {};
    const result = await acceptInvite(token, { password, name }, acceptOpts);
    const step = secondFactorStep(result.user);
    if (step) {
      await setPendingSignIn(result.user, result.workspaceId, step);
      return { ok: true, user: result.user, workspaceId: result.workspaceId, secondFactor: step };
    }
    await completeSignIn(result.user, result.workspaceId);
    return { ok: true, user: result.user, workspaceId: result.workspaceId };
  } catch (e) {
    if (!e.expose) {
      console.error('invite failed', e);
      return { ok: false, reason: 'server' };
    }
    if (e.code === 'KV_NOT_READY') return { ok: false, reason: 'server' };
    if (e.code === 'WEAK_PASSWORD') return { ok: false, reason: 'weak' };
    return { ok: false, reason: e.code === 'EMAIL_TAKEN' ? 'taken' : 'invalid' };
  }
}
