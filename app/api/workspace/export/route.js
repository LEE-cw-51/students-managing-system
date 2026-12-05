import { NextResponse } from 'next/server';
import { getSession } from '../../../../lib/auth.js';
import { auditContext } from '../../../../lib/audit.js';
import { exportWorkspace } from '../../../../lib/workspace-data.js';
import { errorResponse } from '../../../../lib/api-error.js';
import { guardPost } from '../../../../lib/request-guard.js';

export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * Owner-only download of the signed-in workspace: { format: 'json' } for every table, or
 * { format: 'csv', table: 'students' | 'classes' | 'class_members' | 'lessons' | 'counseling_notes' }.
 * Each download is audit-logged (ids and the format only).
 */
export async function POST(req) {
  const refused = guardPost(req);
  if (refused) return refused;
  const session = await getSession();
  if (!session) return NextResponse.json({ ok: false, error: '로그인이 필요합니다.' }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  try {
    const file = await exportWorkspace(session, auditContext(session, req), { format: body.format, table: body.table });
    return new Response(file.body, {
      status: 200,
      headers: {
        'Content-Type': file.contentType,
        'Content-Disposition': `attachment; filename="${file.filename}"`,
        'Cache-Control': 'no-store'
      }
    });
  } catch (e) {
    if (e && e.expose && e.status) return NextResponse.json({ ok: false, error: e.message, code: e.code }, { status: e.status });
    return errorResponse(e);
  }
}
