import { NextResponse } from 'next/server';
import { clearSession, getSession, SESSION_COOKIE } from '../../../../lib/auth.js';
import { auditContext } from '../../../../lib/audit.js';
import { deleteWorkspace } from '../../../../lib/workspace-data.js';
import { errorResponse } from '../../../../lib/api-error.js';
import { guardPost } from '../../../../lib/request-guard.js';

export const runtime = 'nodejs';

/**
 * Owner-only, permanent: { confirm: '작업공간 영구 삭제' } deletes the signed-in workspace and signs
 * the owner out. Only ever called by the owner's own click; nothing schedules it.
 */
export async function POST(req) {
  const refused = guardPost(req);
  if (refused) return refused;
  const session = await getSession();
  if (!session) return NextResponse.json({ ok: false, error: '로그인이 필요합니다.' }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  try {
    const result = await deleteWorkspace(session, auditContext(session, req), { confirm: body.confirm });
    const res = NextResponse.json({ ok: true, data: { workspace_id: result.workspace_id, removed_members: result.removed_members } });
    // Always attach a clear Set-Cookie on the success response so a dangling session cannot remain
    // if clearSession's cookie store path fails after the workspace is already gone.
    res.cookies.set(SESSION_COOKIE, '', {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: 0
    });
    try {
      await clearSession();
    } catch (e) {
      console.error(e);
    }
    return res;
  } catch (e) {
    if (e && e.expose && e.status) return NextResponse.json({ ok: false, error: e.message, code: e.code }, { status: e.status });
    return errorResponse(e);
  }
}
