import { createPasswordReset } from '../../../../../../lib/accounts.js';
import { AUDIT_ACTIONS, adminRoute } from '../../../../../../lib/admin-api.js';

export const runtime = 'nodejs';

/** One-time password reset link for the user -> { path, expires_at }. Earlier reset links stop working. */
export const POST = adminRoute(async ({ params, session, audit }) => {
  const { path, expiresAt } = await createPasswordReset({ userId: params.id, createdBy: session.uid });
  audit(AUDIT_ACTIONS.ADMIN_USER_RESET, params.id);
  return { path, expires_at: expiresAt };
});
