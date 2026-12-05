import { disableTwoFactor } from '../../../../../../lib/accounts.js';
import { AUDIT_ACTIONS, adminRoute } from '../../../../../../lib/admin-api.js';

export const runtime = 'nodejs';

/** Turns off 2FA for a user who lost their phone and recovery codes -> the updated user. */
export const POST = adminRoute(async ({ params, session, audit }) => {
  const { session_version, token_version, ...user } = await disableTwoFactor(params.id, { actorId: session.uid });
  audit(AUDIT_ACTIONS.ADMIN_USER_TWO_FACTOR_RESET, params.id);
  return user;
});
