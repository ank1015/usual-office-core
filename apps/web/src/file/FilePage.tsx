import { Document as LocalDocument } from '@usual-office/core';
import { useState, useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { resetDocView } from '../doc/docState.ts';
import { resetFind } from '../doc/findState.ts';
import { setFocusView } from '../doc/focusView.ts';
import { resetDocumentHosts } from '../editor/ribbon/hosts.tsx';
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
type OpenDocument = { file: StoredDocument; model: LocalDocument };

export function FilePage({ book, id }: Address) {
  const [undo] = useState<WorkbookUndo>(() => new Map());
  const [opened, setOpened] = useState<OpenDocument | { error: string }>();
  const active = useRef<OpenDocument | undefined>(undefined);
  const flushBeforeOpenRef = useRef<(() => void) | undefined>(undefined);
  // The workbook owns the models. Session layout cleanups flush and capture undo before disposal.
  useEffect(
    () => () => {
      active.current?.model.free();
      active.current = undefined;
    },
    [],
  );
  const [docs, setDocs] = useState<FileRecord[]>([]);
  useEffect(() => {
    let live = true;
    flushBeforeOpenRef.current?.();
    function present(next: OpenDocument | { error: string }) {
      const previous = active.current;
      // Session cleanup saves the outgoing edits and undo stack. The frame must also finish
      // rebinding its controls before either side can give up the outgoing wasm model.
      flushSync(() => {
        if ('model' in next) {
          resetDocView(!!previous);
          resetFind();
          resetDocumentHosts(!!previous);
          if (!previous) setFocusView(false);
          active.current = next;
        } else active.current = undefined;
        setOpened(next);
      });
      previous?.model.free();
    }
    function fail(error: unknown) {
      if (live) present({ error: String(error) });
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
        if (active.current?.file.id !== id)
          present({ file, model: LocalDocument.openEditor(file.content) });
      }
    }
    void reload(true).catch(fail);
    const stop = watchSaves((notice) => {
      if (notice.book === book) void reload(false).catch(fail);
    });
    return () => {
      live = false;
      stop();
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
  return (
    <DocumentScreen {...opened} docs={docs} undo={undo} flushBeforeOpenRef={flushBeforeOpenRef} />
  );
}
