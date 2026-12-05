import { type Document as LocalDocument } from '@usual-office/core';
import { useMemo, useCallback, useEffect, useLayoutEffect, useState, useRef } from 'react';
import { DocTabBody, DocTabRibbon, DocTabStatus } from '../doc/DocTab.tsx';
import { useFocusView } from '../doc/focusView.ts';
import { selectBand } from '../doc/table/commands.ts';
import { resetDocView, useDocView } from '../doc/docState.ts';
import { paragraphOf, withEdit } from '../doc/changes/history.ts';
import { resetFind } from '../doc/findState.ts';
import { hrefOf, navigate, useRoute } from '../route.ts';
import {
  checkpointSave,
  deleteWorkbook,
  type FileRecord,
  dismissImportNote,
  saveDocument,
  type StoredDocument,
  type HistoryEntry,
  renameWorkbook,
} from '../storage.ts';
import { currentAuthor } from './comments/author.ts';
import {
  EditorCommandContext,
  type EditorCommands,
  type WorkbookUndo,
  EditorContext,
  useEditorState,
} from './editor.tsx';
import { EditorFocus } from './editorFocus.ts';
import { FileInfoContext } from './fileInfo.ts';
import { DialogHost } from './ribbon/hosts.tsx';
import { Icon } from './ribbon/Icon.tsx';
import { SearchBox } from './ribbon/SearchBox.tsx';
import { Tooltips } from './ribbon/Tooltips.tsx';
import { Toasts, showToast } from './toast.tsx';
import './editor.css';
import './ribbon/ribbon.css';
import './chrome.css';
type Status = 'saved' | 'saving' | 'failed';
type SaveField = 'name' | 'content';
type ContentWrite = { content: string; history: HistoryEntry[]; checkpointed: boolean };
/** While the page is being hidden or closed: a write that needs no read callback to start. */
function checkpoint(id: string, write: ContentWrite) {
  if (write.checkpointed) return undefined;
  const written = checkpointSave(id, write.content, write.history);
  write.checkpointed = written !== undefined;
  return written;
}

/** What the visible "Not saved" note's tooltip says, as Excel explains a problem. */
const NOT_SAVED_TIP =
  "Your latest changes couldn't be saved on this device. Keep this tab open: the next change, or entering the name again, tries again.";

export function DocumentScreen({
  file,
  model,
  docs,
  undo,
}: {
  undo: WorkbookUndo;
  file: StoredDocument;
  model: LocalDocument;
  docs: FileRecord[];
}) {
  const [importNote, setImportNote] = useState(file.importNote);
  const focus = useFocusView();
  const requestedName = useRef(file.bookName);
  // What the File menu shows of the file: its name and when it last changed.
  const [updatedAt, setUpdatedAt] = useState(file.updatedAt);
  const [fields, setFields] = useState<Record<SaveField, Status>>({
    name: 'saved',
    content: 'saved',
  });
  const cancelRename = useRef(false);
  const title = useRef<HTMLInputElement>(null);
  const storedName = docs[0]?.bookName ?? file.bookName;
  useLayoutEffect(() => {
    requestedName.current = storedName;
    if (title.current) title.current.value = storedName;
  }, [storedName]);
  const unsaved = useRef<ContentWrite | undefined>(undefined);
  const pending = useRef<((closing?: boolean) => void) | undefined>(undefined);
  // The scheduled save: cancels whichever of its two triggers has not fired.
  const timer = useRef<(() => void) | undefined>(undefined);
  // A content write is in IndexedDB; edits meanwhile wait for it, then share one write.
  const writing = useRef(0);
  const flush = useCallback(
    (closing = false) => {
      timer.current?.();
      timer.current = undefined;
      const write = pending.current;
      pending.current = undefined;
      if (write) write(closing);
      // The save in progress reports its own result; this only makes sure it lands.
      else if (closing && unsaved.current)
        void checkpoint(file.id, unsaved.current)?.catch(() => undefined);
    },
    [file.id],
  );
  useLayoutEffect(() => {
    const visibility = () => {
      if (document.visibilityState === 'hidden') flush(true);
    };
    const leave = () => flush(true);
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', leave);
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', leave);
      // In-app navigation can read first and merge the latest workbook metadata.
      flush();
    };
  }, [flush]);

  const latest = useRef<Partial<Record<SaveField, Promise<void>>>>({});
  const statuses = Object.values(fields);
  const message = statuses.includes('failed')
    ? 'Not saved'
    : statuses.includes('saving')
      ? 'Saving…'
      : 'Saved to this device';

  // IndexedDB orders transactions on the documents store by the order they start.
  function save(field: SaveField, write: () => Promise<void>, onSaved?: () => void) {
    const setField = (status: Status) => setFields((old) => ({ ...old, [field]: status }));
    setField('saving');
    const finish = (result: Status) => {
      if (result === 'saved') {
        setUpdatedAt(Date.now());
        onSaved?.();
      }
      // A newer save can supersede this one, but only for the same field.
      if (latest.current[field] === saving) setField(result);
    };
    const saving = write().then(
      () => finish('saved'),
      () => finish('failed'),
    );
    latest.current[field] = saving;
  }

  const [entries, setEntries] = useState<HistoryEntry[]>(file.history ?? []);
  const history = useRef(entries);
  const [previous] = useState(() => undo.get(file.id));
  const changing = useEditorState(
    model,
    file.id,
    previous?.content === file.content ? previous.history : undefined,
    (action, at, ops) => {
      const next = withEdit(history.current, {
        at,
        action,
        paragraph: paragraphOf(ops),
        author: currentAuthor(),
      });
      history.current = next;
      setEntries(next);
      if (!pending.current) {
        delete latest.current.content;
        setFields((old) => (old.content === 'saving' ? old : { ...old, content: 'saving' }));
        pending.current = (closing) => writeContent(closing);
        if (writing.current === 0) schedule();
      }
    },
  );
  const { steps } = changing;
  useLayoutEffect(
    () => () => {
      if (steps.current.undos.length || steps.current.redos.length)
        undo.set(file.id, { content: model.toJson(), history: steps.current });
      else undo.delete(file.id);
    },
    [file.id, model, undo, steps],
  );
  /**
   * Save once this edit's frame has painted, so a crash loses at most about one write. A hidden
   * tab paints no frames, so a timer stands in for it.
   */
  function schedule() {
    if (timer.current) return;
    let frame = 0,
      after: ReturnType<typeof setTimeout> | undefined;
    const late = setTimeout(() => flush(), 100);
    frame = requestAnimationFrame(() => {
      after = setTimeout(() => flush());
    });
    timer.current = () => {
      cancelAnimationFrame(frame);
      clearTimeout(after);
      clearTimeout(late);
    };
  }
  function writeContent(closing = false, onSaved?: () => void) {
    save(
      'content',
      async () => {
        const snapshot = { content: model.toJson(), history: history.current, checkpointed: false };
        unsaved.current = snapshot;
        writing.current += 1;
        try {
          await ((closing ? checkpoint(file.id, snapshot) : undefined) ??
            saveDocument(file.id, snapshot.content, snapshot.history));
        } finally {
          writing.current -= 1;
          if (unsaved.current === snapshot) unsaved.current = undefined;
          // Edits made while this was being written.
          if (pending.current && writing.current === 0) schedule();
        }
      },
      onSaved,
    );
  }
  const { keyboard } = changing;
  const focusEditor = useCallback(() => keyboard.current?.(), [keyboard]);
  const mode = useDocView((v) => v.mode);
  const route = useRoute();
  const at = route.page === 'doc' && route.id === file.id ? route.at : undefined;
  const body = useDocView((v) => (at ? v.body : undefined));
  const parts = useDocView((v) => (at ? v.parts : undefined));
  const finder = useDocView((v) => (at ? v.finder : undefined));
  const openId = useDocView((v) => (at ? v.documentId : undefined));
  const visited = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!at) {
      visited.current = undefined;
      return;
    }
    if (at === visited.current || !body || !parts || openId !== file.id) return;
    const target = model.resolveAnchor(at);
    if (target) {
      visited.current = at;
      parts.go(target.range.from);
      finder?.select({ anchor: target.range.from, focus: target.range.to });
    } else {
      const grid = body.tables.get(at),
        first = grid?.cells[0];
      if (grid && first) {
        visited.current = at;
        const selection = selectBand(grid, first, 'Table');
        parts.go(selection.anchor);
        finder?.select(selection);
      }
    }
  }, [at, file.id, model, body, parts, finder, openId]);
  const editor =
    mode === 'Viewing'
      ? {
          ...changing,
          apply: ((input, options) =>
            options?.automatic === true && changing.apply(input, options)) as typeof changing.apply,
          undo: () => undefined,
          redo: () => undefined,
          canUndo: false,
          canRedo: false,
        }
      : changing;
  const apply = useRef(editor.apply);
  useLayoutEffect(() => {
    apply.current = editor.apply;
  }, [editor.apply]);
  const { setError } = editor;
  const commands = useMemo<EditorCommands>(
    () => ({
      model,
      documentId: file.id,
      focusEditor,
      setError,
      apply: (ops, options) => apply.current(ops, options),
    }),
    [model, file.id, focusEditor, setError],
  );
  useState(() => {
    resetDocView();
    resetFind();
  });
  function rename(name: string) {
    if (title.current !== null) title.current.value = name;
    requestedName.current = name;
    saveName(name);
  }

  function saveName(name: string) {
    save('name', () => renameWorkbook(file.book, name).then(() => undefined));
  }

  const state = statuses.includes('failed')
    ? 'failed'
    : statuses.includes('saving')
      ? 'saving'
      : 'saved';

  return (
    <EditorFocus value={focusEditor}>
      <EditorCommandContext value={commands}>
        <EditorContext value={editor}>
          <FileInfoContext
            value={{
              id: file.id,
              history: entries,
              book: file.book,
              bookName: storedName,
              docs,
              flush: async () => {
                flush();
                await Promise.all(Object.values(latest.current));
              },
              name: docs.find((d) => d.id === file.id)?.name ?? file.name,
              createdAt: file.createdAt,
              updatedAt,
              status: message,
              rename,
              editName: () => title.current?.focus(),
              remove: async () => {
                flush();
                await Promise.all(Object.values(latest.current));
                await deleteWorkbook(file.book);
                unsaved.current = undefined;
                navigate({ page: 'workspace' });
              },
              current: () => model.toJson(),
              saveNow: () => {
                if (mode === 'Viewing') return;
                title.current?.blur();
                pending.current = () => writeContent(false, () => showToast('Saved'));
                flush();
              },
            }}
          >
            <div className="editor" data-focus={focus || undefined}>
              <header className="editor-header x-top-bar">
                <a
                  className="x-home"
                  href={hrefOf({ page: 'workspace' })}
                  aria-label="Back to the workspace"
                  data-tip="Back to the workspace"
                >
                  <img src="/icon.svg" width="24" height="24" alt="Usual Office" />
                </a>
                <input
                  ref={title}
                  className="editor-title"
                  aria-label="File name"
                  defaultValue={file.bookName}
                  onFocus={(e) => e.currentTarget.select()}
                  onClick={(e) => e.currentTarget.select()}
                  onBlur={(e) => {
                    if (cancelRename.current) {
                      cancelRename.current = false;
                      e.currentTarget.value = requestedName.current;
                      return;
                    }
                    const name = e.currentTarget.value.trim();
                    e.currentTarget.value = name || requestedName.current;
                    if (
                      name !== '' &&
                      (name !== requestedName.current || fields.name === 'failed')
                    ) {
                      requestedName.current = name;
                      saveName(name);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing) return;
                    const key = e.key.toLowerCase();
                    if (key === 'a' && (e.metaKey || e.ctrlKey)) {
                      e.preventDefault();
                      e.stopPropagation();
                      e.currentTarget.select();
                    } else if (key === 'enter' || key === 'escape') {
                      e.preventDefault();
                      e.stopPropagation();
                      cancelRename.current = key === 'escape';
                      e.currentTarget.blur();
                      editor.focusEditor();
                    }
                  }}
                />
                <span
                  role="status"
                  className="editor-status x-saved"
                  data-state={state}
                  data-tip={state === 'failed' ? NOT_SAVED_TIP : undefined}
                >
                  {state === 'failed' ? <Icon icon="file:not-saved" size={16} /> : null}
                  {message}
                </span>
                <SearchBox />
              </header>
              <div className="x-ribbon-slot">
                <DocTabRibbon canUndo={editor.canUndo} canRedo={editor.canRedo} />
              </div>
              {importNote && (
                <aside className="doc-import-bar" aria-label="Import information">
                  <span role="alert">{importNote}</span>
                  <button
                    aria-label="Dismiss import information"
                    onClick={() => {
                      void dismissImportNote(file.id).then(
                        () => setImportNote(undefined),
                        (error) => editor.setError({ operation: 'setDoc', message: String(error) }),
                      );
                    }}
                  >
                    ×
                  </button>
                </aside>
              )}
              <DocTabBody />
              <div className="x-status-bar">
                <DocTabStatus />
              </div>
              {editor.error && <p role="alert">{editor.error.message}</p>}
              <DialogHost />
              <Toasts />
              <Tooltips />
            </div>
          </FileInfoContext>
        </EditorContext>
      </EditorCommandContext>
    </EditorFocus>
  );
}
