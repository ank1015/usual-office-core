// This device's person, as the app's changes name their author (CHANGE-ENV-001): an ID kept in
// localStorage, and the name given in File › Options. A workbook opened later is opened under
// the name as it is then.

import type { Author } from '@usual-office/core/book';
import { currentAuthor } from '@usual-office/editor';

const AUTHOR_ID_KEY = 'usual-office.author-id';

export function deviceAuthor(): Author {
  let id: string | null = null;
  try {
    id = localStorage.getItem(AUTHOR_ID_KEY);
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem(AUTHOR_ID_KEY, id);
    }
  } catch {
    id ??= 'device';
  }
  return { id, kind: 'person', name: currentAuthor() };
}
