import { Workbook } from '@usual-office/core';
import { useState, useEffect } from 'react';
import { openFile, type SheetFile } from '../storage.ts';
import { SheetEditor } from '../sheet/SheetEditor.tsx';
import { opening } from './opening.ts';
export function FilePage({ id }: { id: string }) {
  const [opened, setOpened] = useState<
    { file: SheetFile; workbook: Workbook } | { error: string }
  >();
  useEffect(() => {
    let live = true;
    let book: Workbook | undefined;
    void openFile(id)
      .then((found) => {
        if (!live) return;
        if (found?.file.kind !== 'sheet') throw new Error('Document not found.');
        book = opening(found.file.content, found.changes);
        setOpened({ file: found.file, workbook: book });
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
  return <SheetEditor {...opened} />;
}
