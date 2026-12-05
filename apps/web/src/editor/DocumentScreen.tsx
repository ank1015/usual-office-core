import { type Document as LocalDocument } from '@usual-office/core';
import { useCallback, useEffect, useState, useRef } from 'react';
import { DocTabBody, DocTabRibbon, DocTabStatus } from '../doc/DocTab.tsx';
import { selectBand } from '../doc/table/commands.ts';
import { resetDocView, useDocView } from '../doc/docState.ts';
import { resetFind } from '../doc/findState.ts';
import { hrefOf, navigate, useRoute } from '../route.ts';
import {
  deleteFile,
  dismissImportNote,
  saveDocument,
  type StoredDocument,
  type HistoryEntry,
  updateFile,
} from '../storage.ts';
import { openCommentsPane } from './comments/CommentsPane.tsx';
import { EditorContext, useEditorState } from './editor.tsx';
import { EditorFocus } from './editorFocus.ts';
import { FileInfoContext } from './fileInfo.ts';
import { closePane, DialogHost, usePaneId } from './ribbon/hosts.tsx';
import { Icon } from './ribbon/Icon.tsx';
import { SearchBox } from './ribbon/SearchBox.tsx';
import { Tooltips } from './ribbon/Tooltips.tsx';
import { Toasts, showToast } from './toast.tsx';
import './editor.css';
import './ribbon/ribbon.css';
import './chrome.css';
type Status = 'saved' | 'saving' | 'failed';
type SaveField = 'name' | 'content';

/** What the visible "Not saved" note's tooltip says, as Excel explains a problem. */
const NOT_SAVED_TIP =
  "Your latest changes couldn't be saved on this device. Keep this tab open: the next change, or entering the name again, tries again.";

export function DocumentScreen({ file, model }: { file: StoredDocument; model: LocalDocument }) {
  const [importNote, setImportNote] = useState(file.importNote);
  const requestedName = useRef(file.name);
  // What the File menu shows of the file: its name and when it last changed.
  const [shownName, setShownName] = useState(file.name);
  const [updatedAt, setUpdatedAt] = useState(file.updatedAt);
  const [fields, setFields] = useState<Record<SaveField, Status>>({
    name: 'saved',
    content: 'saved',
  });
  const commentsOpen = usePaneId() === 'comments';
  const cancelRename = useRef(false);
  const title = useRef<HTMLInputElement>(null);
  const saves = useRef(Promise.resolve());
  const latest = useRef<Partial<Record<SaveField, Promise<void>>>>({});
  const statuses = Object.values(fields);
  const message = statuses.includes('failed')
    ? 'Not saved'
    : statuses.includes('saving')
      ? 'Saving…'
      : 'Saved to this device';

  /** Saves, one save after another, so that changes are kept in the order they were made. */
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
    const saving = saves.current.then(write).then(
      () => finish('saved'),
      () => finish('failed'),
    );
    saves.current = saving;
    latest.current[field] = saving;
  }

  const [entries, setEntries] = useState<HistoryEntry[]>(file.history ?? []);
  const history = useRef(entries);
  const changing = useEditorState(model, file.id, (action) => {
    const content = model.toJson();
    const next = [...history.current, { at: Date.now(), action }].slice(-100);
    history.current = next;
    setEntries(next);
    save('content', async () => {
      await saveDocument(file.id, content, next);
    });
  });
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
  useState(() => {
    resetDocView();
    resetFind();
  });
  function rename(name: string) {
    if (title.current !== null) title.current.value = name;
    requestedName.current = name;
    setShownName(name);
    saveName(name);
  }

  function saveName(name: string) {
    save('name', () => updateFile(file.id, { name }).then(() => undefined));
  }

  const state = statuses.includes('failed')
    ? 'failed'
    : statuses.includes('saving')
      ? 'saving'
      : 'saved';

  return (
    <EditorFocus value={focusEditor}>
      <EditorContext value={editor}>
        <FileInfoContext
          value={{
            id: file.id,
            history: entries,
            name: shownName,
            createdAt: file.createdAt,
            updatedAt,
            status: message,
            rename,
            editName: () => title.current?.focus(),
            remove: async () => {
              await saves.current;
              await deleteFile(file.id);
              navigate({ page: 'workspace' });
            },
            current: () => model.toJson(),
            saveNow: () => {
              if (mode === 'Viewing') return;
              title.current?.blur();
              const content = model.toJson(),
                changes = history.current;
              save(
                'content',
                async () => {
                  await saveDocument(file.id, content, changes);
                },
                () => showToast('Saved'),
              );
            },
          }}
        >
          <div className="editor">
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
                defaultValue={file.name}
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
                  if (name !== '' && (name !== requestedName.current || fields.name === 'failed')) {
                    requestedName.current = name;
                    setShownName(name);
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
              <button
                type="button"
                className="x-btn x-header-comments"
                aria-label="Comments"
                aria-pressed={commentsOpen}
                onClick={() => (commentsOpen ? closePane() : openCommentsPane())}
              >
                <Icon icon="review:show-comments" size={16} />
                <span>Comments</span>
              </button>
            </header>
            <div className="x-ribbon-slot">
              <DocTabRibbon />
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
    </EditorFocus>
  );
}
