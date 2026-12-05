import { Document as LocalDocument } from '@usual-office/core';
import { useState, useEffect } from 'react';
import { openFile, type StoredDocument } from '../storage.ts';
import { DocumentScreen } from '../editor/DocumentScreen.tsx';
export function FilePage({ id }: { id: string }) {
  const [opened, setOpened] = useState<
    { file: StoredDocument; model: LocalDocument } | { error: string }
  >();
  useEffect(() => {
    let live = true;
    let book: LocalDocument | undefined;
    void openFile(id)
      .then((found) => {
        if (!live) return;
        if (!found) throw new Error('Document not found.');
        book = LocalDocument.openEditor(found.content);
        setOpened({ file: found, model: book });
      })
      .catch((e: unknown) => {
        if (live) setOpened({ error: String(e) });
      });
    return () => {
      live = false;
      book?.free();
    };
  }, [id]);
  if (!opened) return null;
  if ('error' in opened)
    return (
      <main>
        <p role="alert">{opened.error}</p>
        <a href="#/">Back to the workspace</a>
      </main>
    );
  return <DocumentScreen {...opened} />;
}
