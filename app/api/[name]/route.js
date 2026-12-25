import { NextResponse } from 'next/server';
import { getSession, serviceFor } from '../../../lib/auth.js';
import { isPublicApi } from '../../../lib/store.js';
import { errorResponse } from '../../../lib/api-error.js';
import { guardPost } from '../../../lib/request-guard.js';
import { OWNER_API, READ_API } from '../../../lib/public-api.js';
import { requireOwner } from '../../../lib/workspace-data.js';

export const runtime = 'nodejs';

export async function POST(req, ctx) {
  const refused = guardPost(req);
  if (refused) return refused;
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ ok: false, error: '로그인이 필요합니다.' }, { status: 401 });
  }
  const { name } = await ctx.params;
  const body = await req.json().catch(() => ({}));
  const args = Array.isArray(body.args) ? body.args : [];
  // Every service function this request asks for: one name, or each call of an apiBatch.
  const names = name === 'apiBatch'
    ? (Array.isArray(args[0]) ? args[0] : []).map((c) => (c ? c.name : ''))
    : [name];
  try {
    if (names.some((n) => OWNER_API.has(n))) await requireOwner(session);
    // A request made only of reads does not wait for the workspace lock.
    const read = names.length > 0 && names.every((n) => READ_API.has(n));
    const data = await serviceFor(session, req)((api) => {
      if (name === 'apiBatch') {
        const calls = args[0] || [];
        return calls.map((c) => {
          if (!c || !isPublicApi(api, c.name)) {
            throw new Error('알 수 없는 API입니다.');
          }
          return api[c.name].apply(api, c.args || []);
        });
      }
      if (!isPublicApi(api, name)) {
        throw new Error('알 수 없는 API입니다.');
      }
      return api[name].apply(api, args);
    }, { read });
    return NextResponse.json({ ok: true, data });
  } catch (e) {
    return errorResponse(e);
  }
}
