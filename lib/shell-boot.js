/**
 * The shell's boot data comes from two places: getShellBootstrap (settings, today, search lists),
 * which the browser asks for again after a change, and a few fields only the server layout knows
 * (app/(lms)/layout.js). A refresh must keep the layout's fields: the fresh answer does not have them.
 */

/** Fields app/(lms)/layout.js adds to the boot data. tests/shell-boot.test.js checks this list against it. */
export const SERVER_BOOT_KEYS = ['ai_enabled', 'agent_enabled', 'user', 'owner'];

/** The boot data after a refresh: everything from the fresh answer, the layout's fields from before. */
export function mergeBoot(prev, next) {
  const out = { ...next };
  SERVER_BOOT_KEYS.forEach((key) => {
    out[key] = prev ? prev[key] : undefined;
  });
  return out;
}
