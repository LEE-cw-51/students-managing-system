import { setUserDisabled } from '../../../../../../lib/accounts.js';
import { AUDIT_ACTIONS, adminError, adminRoute, jsonBody } from '../../../../../../lib/admin-api.js';

export const runtime = 'nodejs';

/** { disabled: boolean } -> the updated user. Disabling signs the user out at once. */
export const POST = adminRoute(async ({ req, params, session, audit }) => {
  const body = await jsonBody(req);
  if (typeof body.disabled !== 'boolean') throw adminError('요청이 올바르지 않습니다.');
  const { session_version, token_version, ...user } = await setUserDisabled(params.id, body.disabled, { actorId: session.uid });
  audit(body.disabled ? AUDIT_ACTIONS.ADMIN_USER_DISABLE : AUDIT_ACTIONS.ADMIN_USER_ENABLE, user.id);
  return user;
});
