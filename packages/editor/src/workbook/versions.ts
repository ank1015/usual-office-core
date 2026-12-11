// Versions of a tab's content (sheets' grids, a slides tab) as the editors keep and show them:
// the backend's `Version`s, read through the session. A backend without versions has none.

import type { Version } from '@usual-office/core/backend';

export type { Version };

/** A grids or slides version is kept at most this often while editing. */
export const VERSION_MS = 300_000;
