// The local name used for comments and tracked changes.
const AUTHOR_KEY = 'usual-office.comments.author';

export function currentAuthor(): string {
  return localStorage.getItem(AUTHOR_KEY)?.trim() || 'You';
}

export function setAuthor(name: string) {
  localStorage.setItem(AUTHOR_KEY, name.trim() || 'You');
}
