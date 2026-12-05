import { currentAccount } from '../../account/account.ts';
import { currentAuthor } from '../../sheet/comments/author.ts';
import type { PresenceLink } from '../../sync/session.ts';

export function reviewAuthor(link: PresenceLink | undefined) {
  return link?.peers.self?.name ?? currentAccount()?.email ?? currentAuthor();
}
