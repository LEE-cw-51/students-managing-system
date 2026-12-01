import {
  beginTwoFactor,
  disableTwoFactor,
  enableTwoFactor,
  regenerateRecoveryCodes,
  twoFactorStatus,
  verifySecondFactor
} from '../../../../lib/accounts.js';
import { getSession } from '../../../../lib/auth.js';
import { reserveTwoFactorAttempt } from '../../../../lib/login-limit.js';
import { guardPost } from '../../../../lib/request-guard.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const fail = (status, error, code) => Response.json({ ok: false, error, code }, { status });
const BAD_CODE = '인증 코드가 올바르지 않습니다.';

function failed(e) {
  if (e && e.expose) return fail(400, e.message, e.code);
  console.error('2fa settings failed', e);
  return fail(500, '서버 오류가 발생했습니다.');
}

/** The signed-in user's 2FA state: { enabled, required, recovery_left }. */
export async function GET() {
  const session = await getSession();
  if (!session) return fail(401, '로그인이 필요합니다.');
  try {
    return Response.json({ ok: true, data: await twoFactorStatus(session.uid) });
  } catch (e) {
    return failed(e);
  }
}

/**
 * { action: 'setup' } -> { secret, uri }; { action: 'enable', code } -> { recovery_codes };
 * { action: 'recovery', code } -> { recovery_codes } (new set); { action: 'disable', code }.
 * Every action with a code counts against reserveTwoFactorAttempt for this user.
 */
export async function POST(req) {
  const refused = guardPost(req);
  if (refused) return refused;
  const session = await getSession();
  if (!session) return fail(401, '로그인이 필요합니다.');
  const body = await req.json().catch(() => ({}));
  const action = body && typeof body.action === 'string' ? body.action : '';
  const code = String((body && body.code) || '').slice(0, 64);
  try {
    if (action === 'setup') return Response.json({ ok: true, data: await beginTwoFactor(session.uid) });
    if (!['enable', 'recovery', 'disable'].includes(action)) return fail(400, '요청이 올바르지 않습니다.');
    if (!code.trim()) return fail(400, '인증 코드를 입력해 주세요.');
    const gate = await reserveTwoFactorAttempt(session.uid);
    if (!gate.ok) {
      const minutes = Math.max(1, Math.ceil(gate.retryAfterMs / 60000));
      return fail(429, `인증 코드 입력이 너무 많습니다. 약 ${minutes}분 뒤에 다시 시도해 주세요.`);
    }
    if (action === 'enable') {
      const r = await enableTwoFactor(session.uid, code);
      if (!r) return fail(400, BAD_CODE, 'BAD_CODE');
      return Response.json({ ok: true, data: { recovery_codes: r.recoveryCodes } });
    }
    if (action === 'disable') {
      const status = await twoFactorStatus(session.uid);
      if (status.required) return fail(400, '관리자 계정은 2단계 인증을 끌 수 없습니다.', 'TWO_FACTOR_REQUIRED');
      if (!(await verifySecondFactor(session.uid, code))) return fail(400, BAD_CODE, 'BAD_CODE');
      await disableTwoFactor(session.uid, { self: true });
      return Response.json({ ok: true, data: { enabled: false } });
    }
    if (!(await verifySecondFactor(session.uid, code))) return fail(400, BAD_CODE, 'BAD_CODE');
    return Response.json({ ok: true, data: { recovery_codes: await regenerateRecoveryCodes(session.uid) } });
  } catch (e) {
    return failed(e);
  }
}
