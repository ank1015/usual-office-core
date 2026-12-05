import { Document as LocalDocument } from '@usual-office/core';
import { useState, useEffect } from 'react';
import {
  openFile,
  listFiles,
  recentWorkbooks,
  watchSaves,
  workbookDocuments,
  type FileRecord,
  type StoredDocument,
} from '../storage.ts';
import type { WorkbookUndo } from '../editor/editor.tsx';
import { navigate } from '../route.ts';
import { DocumentScreen } from '../editor/DocumentScreen.tsx';

type Address = { book: string; id?: string | undefined };
export function FilePage(address: Address) {
  const [undo] = useState<WorkbookUndo>(() => new Map());
  return <DocumentPage key={address.id ?? ''} {...address} undo={undo} />;
}
function DocumentPage({ book, id, undo }: Address & { undo: WorkbookUndo }) {
  const [opened, setOpened] = useState<
    { file: StoredDocument; model: LocalDocument } | { error: string }
  >();
  const [docs, setDocs] = useState<FileRecord[]>([]);
  useEffect(() => {
    let live = true;
    let model: LocalDocument | undefined;
    function fail(error: unknown) {
      if (live) setOpened({ error: String(error) });
    }
    async function reload(initial: boolean) {
      const files = workbookDocuments(await listFiles(), book);
      if (!live) return;
      if (!id || !files.some((d) => d.id === id)) {
        const next = id ? !initial && files[0] : recentWorkbooks(files)[0];
        navigate(next ? { page: 'doc', book, id: next.id } : { page: 'workspace' });
        return;
      }
      setDocs(files);
      if (initial) {
        const file = await openFile(book, id);
        if (!live) return;
        if (!file) return navigate({ page: 'workspace' });
        model = LocalDocument.openEditor(file.content);
        setOpened({ file, model });
      }
    }
    void reload(true).catch(fail);
    const stop = watchSaves((notice) => {
      if (notice.book === book) void reload(false).catch(fail);
    });
    return () => {
      live = false;
      stop();
      model?.free();
    };
  }, [book, id]);
  if (!opened) return null;
  if ('error' in opened)
    return (
      <main>
        <p role="alert">{opened.error}</p>
        <a href="#/">Back to the workspace</a>
      </main>
    );
  return <DocumentScreen {...opened} docs={docs} undo={undo} />;
}
