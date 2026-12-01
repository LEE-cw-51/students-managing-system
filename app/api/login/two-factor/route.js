import { NextResponse } from 'next/server';
import { beginBrowserEnrollment, loginLimitMessage, verifyBrowserSecondFactor } from '../../../../lib/identity.js';
import { guardPost } from '../../../../lib/request-guard.js';

export const runtime = 'nodejs';

const EXPIRED = '로그인 시간이 지났습니다. 처음부터 다시 로그인해 주세요.';
const SERVER = '로그인 중 오류가 발생했습니다. 잠시 뒤에 다시 시도해 주세요.';

const fail = (status, error, code) => NextResponse.json({ ok: false, error, code }, { status });

/**
 * Second login step for the pending sign-in on this browser (lms_pending cookie).
 * { action: 'setup' } -> { secret, uri } (enrollment only); { code } -> signs in,
 * with { recovery_codes } when this login turned 2FA on.
 */
export async function POST(req) {
  const refused = guardPost(req);
  if (refused) return refused;
  const body = await req.json().catch(() => ({}));

  if (body && body.action === 'setup') {
    const r = await beginBrowserEnrollment();
    if (r.ok) return NextResponse.json({ ok: true, data: { secret: r.secret, uri: r.uri } });
    if (r.reason === 'expired') return fail(401, EXPIRED, 'EXPIRED');
    if (r.reason === 'invalid') return fail(400, r.message);
    return fail(500, SERVER);
  }

  const code = String((body && body.code) || '').slice(0, 64);
  if (!code.trim()) return fail(400, '인증 코드를 입력해 주세요.');
  const r = await verifyBrowserSecondFactor({ code, headers: req.headers });
  if (r.ok) {
    return NextResponse.json({ ok: true, data: { recovery_codes: r.recoveryCodes || null, recovery_left: r.recoveryLeft ?? null } });
  }
  if (r.reason === 'limited') {
    const retryAfter = String(Math.max(1, Math.ceil(r.retryAfterMs / 1000)));
    return NextResponse.json({ ok: false, error: loginLimitMessage(r.retryAfterMs) }, { status: 429, headers: { 'Retry-After': retryAfter } });
  }
  if (r.reason === 'expired') return fail(401, EXPIRED, 'EXPIRED');
  if (r.reason === 'bad_code') return fail(401, '인증 코드가 올바르지 않습니다. 앱의 새 코드나 복구 코드를 입력해 주세요.', 'BAD_CODE');
  if (r.reason === 'invalid') return fail(400, r.message);
  return fail(500, SERVER);
}
