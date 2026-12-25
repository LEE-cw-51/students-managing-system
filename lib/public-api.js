// Service functions the browser calls through /api/[name] (directly or inside apiBatch).
// Anything else on the service object stays server-only.
// Names are owned by src/service-domains.js (same maps createService uses for domain seams).
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { publicApiNames, ownerOnlyApiNames, readApiNames } = require('../src/service-domains.js');

export const PUBLIC_API = new Set(publicApiNames());

/** Public names only the workspace's owner may call (docs/adr/0003-workspace-roles.md). */
export const OWNER_API = new Set(ownerOnlyApiNames());

/** Public names that only read: served without the workspace lock (withService options.read). */
export const READ_API = new Set(readApiNames());
