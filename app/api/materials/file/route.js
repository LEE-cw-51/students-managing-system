import { NextResponse } from 'next/server';
import { getSession } from '../../../../lib/auth.js';
import { errorResponse } from '../../../../lib/api-error.js';
import { materialsEnabled, openPdf } from '../../../../lib/materials.js';

export const runtime = 'nodejs';

const notFound = () => NextResponse.json({ ok: false, error: '자료를 찾을 수 없습니다.' }, { status: 404 });

/** One PDF, shown in a new browser tab: ?doc=<document id>&file=<file key>. */
export async function GET(req) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ ok: false, error: '로그인이 필요합니다.' }, { status: 401 });
  }
  if (!materialsEnabled(session)) return notFound();
  const params = new URL(req.url).searchParams;
  try {
    const opened = await openPdf(params.get('doc') || '', params.get('file') || '');
    if (!opened) return notFound();
    const name = opened.file.path.split('/').pop();
    return new NextResponse(opened.response.body, {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="material.pdf"; filename*=UTF-8''${encodeURIComponent(name)}`,
        'Cache-Control': 'no-store'
      }
    });
  } catch (e) {
    return errorResponse(e);
  }
}
