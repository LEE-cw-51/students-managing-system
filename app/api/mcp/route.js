import { handleMcpRequest } from '../../../lib/mcp-server.js';
import { tokenRunner, unauthorizedResponse, verifyAccessToken } from '../../../lib/oauth.js';
import { AUDIT_ACTIONS, auditContext } from '../../../lib/audit.js';
import { recordAudit } from '../../../lib/store.js';

export const runtime = 'nodejs';
export const maxDuration = 60;

function bearer(req) {
  const m = /^Bearer\s+(.+)$/i.exec((req.headers.get('authorization') || '').trim());
  return m ? m[1].trim() : '';
}

/** Bearer token payload (with its workspace and user), or null when the token is missing, expired or revoked. */
async function authorize(req) {
  const token = bearer(req);
  if (!token) return null;
  const payload = await verifyAccessToken(token);
  return payload ? { token, payload } : null;
}

// Stateless: there is no session to stream to (GET) or to end (DELETE).
function methodNotAllowed() {
  return Response.json(
    { jsonrpc: '2.0', error: { code: -32000, message: '이 서버는 POST 요청만 받습니다.' }, id: null },
    { status: 405, headers: { Allow: 'POST' } }
  );
}

/** Claude 커넥터 (remote MCP, Streamable HTTP). */
export async function POST(req) {
  const auth = await authorize(req);
  if (!auth) return unauthorizedResponse(req);
  const p = auth.payload;
  // Claude reads workspace data through tool calls: record that (which tool, never its arguments or results).
  const called = await req.clone().json().then((m) => (m && m.method === 'tools/call' && m.params ? m.params.name : ''), () => '');
  if (called) await recordAudit(p.wid, auditContext({ uid: p.uid }, req), [{ action: AUDIT_ACTIONS.AI_SEND_MCP, target: String(called) }]);
  return handleMcpRequest(req, {
    run: tokenRunner(p, req),
    authInfo: { token: auth.token, clientId: String(p.client_id || p.cid || ''), scopes: [], expiresAt: typeof p.exp === 'number' ? p.exp : undefined }
  });
}

export async function GET(req) {
  if (!(await authorize(req))) return unauthorizedResponse(req);
  return methodNotAllowed();
}

export async function DELETE(req) {
  if (!(await authorize(req))) return unauthorizedResponse(req);
  return methodNotAllowed();
}
