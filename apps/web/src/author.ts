// This device's person, as the app's changes name their author (CHANGE-ENV-001): an ID and the
// name given in File › Options, both kept in localStorage. A workbook opened later is opened
// under the name as it is then.

import type { Author } from '@usual-office/core/book';
import type { Session } from '@usual-office/session';

const AUTHOR_ID_KEY = 'usual-office.author-id';
const AUTHOR_NAME_KEY = 'usual-office.author-name';

function kept(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function keep(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Kept for this page only.
  }
}

export function deviceAuthor(): Author {
  let id = kept(AUTHOR_ID_KEY);
  if (!id) {
    id = crypto.randomUUID();
    keep(AUTHOR_ID_KEY, id);
  }
  return { id, kind: 'person', name: kept(AUTHOR_NAME_KEY)?.trim() || 'You' };
}

/** Keeps the name the person gives in an open workbook, for the workbooks they open later. */
export function keepAuthorName(session: Session): () => void {
  return session.on('author', (author) => keep(AUTHOR_NAME_KEY, author.name ?? ''));
}
