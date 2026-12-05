// Who writes a comment. There are no accounts yet: the name is kept in this browser, "You" until
// one is set. Accounts replace this function, and nothing else needs to change.

const AUTHOR_KEY = 'usual-office.comments.author';

export function currentAuthor(): string {
  return localStorage.getItem(AUTHOR_KEY)?.trim() || 'You';
}
