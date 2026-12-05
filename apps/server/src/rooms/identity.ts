// Who a connection to a room is, as the Worker found it (src/files/access.ts) before passing the
// connection on. The room trusts it: only the Worker reaches a room.

import type { Author } from '@usual-office/core';

/** What someone may do with a file: own it (and share it), change it, or only see it. */
export type Role = 'owner' | 'edit' | 'view';

export type Identity =
  /** A signed-in account with access to the file. */
  | { kind: 'account'; accountId: string; email: string; role: Role }
  /** Someone who opened a link, under the name they typed. */
  | { kind: 'guest'; guestId: string; linkId: string; name: string; role: Role };

/** The header the Worker passes the identity in, as JSON. */
export const IDENTITY_HEADER = 'X-Room-Identity';

/** Whom a connection's changes are credited to: set by the room on every change it places. */
export function authorOf(identity: Identity): Author {
  return identity.kind === 'account'
    ? { id: identity.accountId, name: identity.email }
    : { id: identity.guestId, name: identity.name };
}

/** Which connections a change of access is for: an account's, or those through a file's links. */
export type Audience = { account: string } | { links: true };
