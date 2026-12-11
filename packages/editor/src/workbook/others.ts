// Other workbooks than the one an editor shows (decision 0046): opened from its session's backend
// for what reads or follows them (a canvas library in another workbook, a link's value, a view),
// each kept open while something uses it, and shared by what uses it at once.

import { openWorkbook, type Session } from '@usual-office/session';
import { showAssets } from '../image.ts';

type Held = { opening: Promise<Session>; users: number; hide?: () => void };

// Per session: two editors on a page each open their own.
const held = new WeakMap<Session, Map<string, Held>>();

/** A workbook opened beside `session`, from its backend, as its author: `release` lets it go.
 * The editor's own workbook is the session itself. */
export async function useWorkbook(
  session: Session,
  id: string,
): Promise<{ session: Session; release: () => void }> {
  if (id === session.id) return { session, release: () => undefined };
  let books = held.get(session);
  if (!books) held.set(session, (books = new Map()));
  let entry = books.get(id);
  if (!entry) {
    const opening = openWorkbook({
      backend: session.backend,
      id,
      author: session.author,
      lazy: true,
    });
    const made: Held = { opening, users: 0 };
    entry = made;
    books.set(id, made);
    opening.then(
      // Its pictures drawn from its bytes while it is open.
      (other) => {
        made.hide = showAssets(other.assets);
      },
      () => {
        if (books.get(id) === made) books.delete(id);
      },
    );
  }
  const current = entry;
  current.users++;
  const other = await current.opening.catch((error: unknown) => {
    current.users--;
    throw error;
  });
  let released = false;
  return {
    session: other,
    release: () => {
      if (released) return;
      released = true;
      if (--current.users > 0) return;
      if (books.get(id) === current) books.delete(id);
      current.hide?.();
      void other.close().catch(() => undefined);
    },
  };
}

/** Runs `use` with another workbook open (`useWorkbook`), and lets it go after. */
export async function withWorkbook<T>(
  session: Session,
  id: string,
  use: (other: Session) => T | Promise<T>,
): Promise<T> {
  const { session: other, release } = await useWorkbook(session, id);
  try {
    return await use(other);
  } finally {
    release();
  }
}

/** Runs `use` with the engine of a target in a workbook (its tab's ID, or `sheets`), opened for
 * it when no one has it open, and freed after then. */
export async function withEngine<T>(
  session: Session,
  target: string,
  use: (engine: unknown) => T | Promise<T>,
): Promise<T | undefined> {
  const wasOpen = session.has(target);
  const opened = await session.open(target);
  if (!opened) return undefined;
  try {
    return await use(opened.engine);
  } finally {
    opened.close();
    if (!wasOpen && !session.has(target)) opened.engine.free?.();
  }
}
