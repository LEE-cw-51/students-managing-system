import { NextResponse } from 'next/server';
import { getSession } from '../../../../lib/auth.js';
import { errorResponse } from '../../../../lib/api-error.js';
import { getCatalog, materialsEnabled, publicCatalog } from '../../../../lib/materials.js';

export const runtime = 'nodejs';

const NO_STORE = { headers: { 'Cache-Control': 'no-store' } };

/** ?probe=1 only says whether this workspace has materials; ?refresh=1 asks GitHub again. */
export async function GET(req) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ ok: false, error: '로그인이 필요합니다.' }, { status: 401 });
  }
  const params = new URL(req.url).searchParams;
  const enabled = materialsEnabled(session);
  if (!enabled || params.get('probe') === '1') {
    return NextResponse.json({ ok: true, data: { enabled } }, NO_STORE);
  }
  try {
    const loaded = await getCatalog({ refresh: params.get('refresh') === '1' });
    return NextResponse.json({ ok: true, data: { enabled, ...publicCatalog(loaded) } }, NO_STORE);
  } catch (e) {
    return errorResponse(e);
  }
}
