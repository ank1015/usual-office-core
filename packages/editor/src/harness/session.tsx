// The harnesses' workbooks: opened from the app's IndexedDB database, as the app opens them, for
// as long as what shows them is on the page.
import { useEffect, useState, type ReactNode } from 'react';

import type { Backend } from '@usual-office/core/backend';
import { openWorkbook, type OpenWorkbookOptions, type Session } from '@usual-office/session';
import { indexedDbBackend } from '@usual-office/session/indexeddb';

import { currentAuthor } from '../index.ts';

/** The app's database: the harnesses open what its pages made. */
export const backend: Backend = indexedDbBackend({ name: 'usual-office-documents' });

/** This page's person. */
export const author = () => ({ id: 'harness', kind: 'person' as const, name: currentAuthor() });

/** `book` open while the component is shown; undefined until it is. */
export function useOpened(
  book: string,
  more: Partial<OpenWorkbookOptions> = {},
): Session | undefined {
  const [session, setSession] = useState<Session>();
  const key = JSON.stringify(Object.keys(more));
  useEffect(() => {
    let live = true;
    let opened: Session | undefined;
    void openWorkbook({ backend, id: book, author: author(), lazy: true, ...more }).then(
      (next) => {
        if (!live) return void next.close();
        opened = next;
        setSession(next);
      },
    );
    return () => {
      live = false;
      setSession(undefined);
      void opened?.close().catch(() => undefined);
    };
    // `more` is fixed for a harness's component: read when it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book, key]);
  return session;
}

/** Renders `children` with `book` open. */
export function Opened({
  book,
  more,
  children,
}: {
  book: string;
  more?: Partial<OpenWorkbookOptions>;
  children: (session: Session) => ReactNode;
}) {
  const session = useOpened(book, more);
  return session ? children(session) : <p>Opening…</p>;
}
