import { type Workbook } from '@usual-office/core';
import { useState, useRef } from 'react';
import { DocTabBody, DocTabRibbon, DocTabStatus } from '../doc/DocTab.tsx';
import { resetDocView, useDocView } from '../doc/docState.ts';
import { resetFind } from '../doc/findState.ts';
import { hrefOf } from '../route.ts';
import { saveChanges, type SheetFile, updateFile } from '../storage.ts';
import { EditorContext, useEditorState } from './editor.tsx';
import { FileInfoContext } from './fileInfo.ts';
import { DialogHost } from './ribbon/hosts.tsx';
import { Icon } from './ribbon/Icon.tsx';
import { SearchBox } from './ribbon/SearchBox.tsx';
import { Tooltips } from './ribbon/Tooltips.tsx';
import { Toasts } from './toast.tsx';
import './sheet.css';
import './ribbon/ribbon.css';
import './excel.css';
type Status = 'saved' | 'saving' | 'failed';
type SaveField = 'name' | 'content';

/** What the visible "Not saved" note's tooltip says, as Excel explains a problem. */
const NOT_SAVED_TIP =
  "Your latest changes couldn't be saved on this device. Keep this tab open: the next change, or entering the name again, tries again.";

export function SheetEditor({ file, workbook }: { file: SheetFile; workbook: Workbook }) {
  const requestedName = useRef(file.name);
  // What the File menu shows of the file: its name and when it last changed.
  const [shownName, setShownName] = useState(file.name);
  const [updatedAt, setUpdatedAt] = useState(file.updatedAt);
  const [fields, setFields] = useState<Record<SaveField, Status>>({
    name: 'saved',
    content: 'saved',
  });
  const title = useRef<HTMLInputElement>(null);
  const saves = useRef(Promise.resolve());
  const latest = useRef<Partial<Record<SaveField, Promise<void>>>>({});
  const statuses = Object.values(fields);
  const message = statuses.includes('failed')
    ? 'Not saved'
    : statuses.includes('saving')
      ? 'Saving…'
      : 'All changes saved';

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

  const changing = useEditorState(workbook, {
    onChange: ({ envelope }) => {
      save('content', () => saveChanges(file.id, [envelope]));
    },
  });
  const editor =
    useDocView().mode === 'Viewing'
      ? {
          ...changing,
          apply: () => false,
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
    <EditorContext value={editor}>
      <FileInfoContext
        value={{
          id: file.id,
          name: shownName,
          createdAt: file.createdAt,
          updatedAt,
          status: message,
          rename,
          current: () => workbook.toJson(),
        }}
      >
        <div className="editor">
          <header className="sheet-header x-top-bar">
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
              className="sheet-title"
              aria-label="File name"
              defaultValue={file.name}
              onBlur={(e) => {
                const name = e.currentTarget.value.trim();
                if (name !== '' && (name !== requestedName.current || fields.name === 'failed')) {
                  requestedName.current = name;
                  setShownName(name);
                  saveName(name);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur();
              }}
            />
            <span
              role="status"
              className="sheet-status x-saved"
              data-state={state}
              data-tip={state === 'failed' ? NOT_SAVED_TIP : undefined}
            >
              {state === 'failed' ? <Icon icon="file:not-saved" size={16} /> : null}
              {message}
            </span>
            <SearchBox />
          </header>
          <div className="x-ribbon-slot">
            <DocTabRibbon />
          </div>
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
  );
}
