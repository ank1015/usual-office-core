import {
  memo,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { currentAuthor } from '../editor/comments/author.ts';
import {
  type Editor,
  type EditorCommands,
  EditorCommandContext,
  EditorContext,
  useEditorState,
  type WorkbookUndo,
} from '../editor/editor.tsx';
import { EditorFocus } from '../editor/editorFocus.ts';
import {
  type FileInfo,
  FileInfoContext,
  getFileStatus,
  publishFileStatus,
} from '../editor/fileInfo.ts';
import { hostsOf } from '../editor/ribbon/hosts.tsx';
import { SearchBox } from '../editor/ribbon/SearchBox.tsx';
import { Tooltips } from '../editor/ribbon/Tooltips.tsx';
import { showToast } from '../editor/toast.tsx';
import {
  type EditorInstance,
  useEditorHost,
  useEditorInstance,
  useNavigate,
  useRoute,
} from '../host.tsx';
import type { TabFile as FileRecord, TabFile as StoredDocument } from '../workbook/files.ts';
import { renameWorkbook } from '../workbook/tabOps.ts';
import { paragraphOf } from './changes/history.ts';
import { docStateOf, modesFor, useDocView } from './docState.ts';
import { onlyComments, textLocked } from './review/actions.ts';
import { DocTabBody, DocTabRibbon, DocTabStatus } from './DocTab.tsx';
import { DocumentBook } from './DocumentBook.ts';
import { findOf } from './findState.ts';
import { selectBand } from './table/commands.ts';
import { extensionsOf, isBuiltIn } from '../extensions/registry.ts';
import { typeText } from './edits.ts';
import { insertEdit, insertionMarks } from './insert/insertEdit.ts';

export { DocTabBody, DocTabRibbon, DocTabStatus, DocumentBook, SearchBox, Tooltips };

/** As `editor` opens a document: its view, what it finds and its dialog and pane start afresh,
 * keeping what belongs to the workbook when it is the same one (`sameWorkbook`). */
export function resetDocumentEditor(
  editor: Pick<EditorInstance, 'instances'>,
  sameWorkbook: boolean,
) {
  docStateOf(editor).reset(sameWorkbook);
  findOf(editor).reset();
  hostsOf(editor).resetDocumentHosts(sameWorkbook);
}

export type DocStatus = 'saved' | 'saving' | 'failed';

export type DocSessionProps = {
  undo: WorkbookUndo;
  file: StoredDocument;
  book: DocumentBook;
  docs: FileRecord[];
  flushBeforeOpenRef: RefObject<(() => void) | undefined>;
};

export type DocSessionValues = { editor: Editor; commands: EditorCommands; info: FileInfo };
export type DocFrameValues = DocSessionValues & {
  requestedName: RefObject<string>;
  nameFailed: boolean;
  state: DocStatus;
};

const noFocus = () => undefined;
const noop = () => undefined;

function statusMessage(state: DocStatus): string {
  return state === 'failed' ? 'Not saved' : state === 'saving' ? 'Saving…' : 'Saved to this device';
}

function combinedStatus(nameStatus: DocStatus, content: DocStatus): DocStatus {
  if (nameStatus === 'failed' || content === 'failed') return 'failed';
  if (nameStatus === 'saving' || content === 'saving') return 'saving';
  return 'saved';
}

export function SessionContexts({
  session,
  children,
}: {
  session?: DocSessionValues | undefined;
  children: ReactNode;
}) {
  return (
    <EditorFocus value={session?.commands.focusEditor ?? noFocus}>
      <EditorCommandContext value={session?.commands ?? null}>
        <EditorContext value={session?.editor ?? null}>
          <FileInfoContext value={session?.info}>{children}</FileInfoContext>
        </EditorContext>
      </EditorCommandContext>
    </EditorFocus>
  );
}

export const DocumentSession = memo(function DocumentSession({
  file,
  book,
  docs,
  undo,
  titleRef,
  publish,
  contentReady,
  flushBeforeOpenRef,
}: DocSessionProps & {
  contentReady: boolean;
  titleRef: RefObject<HTMLInputElement | null>;
  publish: (values: DocFrameValues) => void;
}) {
  const navigate = useNavigate();
  const instance = useEditorInstance();
  // The host's `mode` bounds the modes the person may choose.
  const hostMode = useEditorHost().mode;
  useLayoutEffect(
    () =>
      docStateOf(instance).allow(modesFor(hostMode, isBuiltIn(instance, 'usual-office.comments'))),
    [instance, hostMode],
  );
  // Extensions type into the document shown (`ExtensionContext.insertText`).
  useLayoutEffect(() => {
    const registry = extensionsOf(instance);
    const docState = docStateOf(instance);
    const insert = (text: string) =>
      !textLocked(docState.view().mode) &&
      insertEdit(
        (index, _documentId, at) => typeText(index, at, text, insertionMarks(index, at, docState)),
        docState,
      );
    registry.insertText = insert;
    return () => {
      if (registry.insertText === insert) registry.insertText = undefined;
    };
  }, [instance]);
  const model = book.model;
  const requestedName = useRef(file.bookName);
  // Volatile save status / modified timestamp / history live in an external store so
  // keystroke saving -> saved transitions only re-render the header badge & open panes.
  const updatedAtRef = useRef(file.updatedAt);
  const nameStatusRef = useRef<DocStatus>('saved');
  const storedName = docs[0]?.bookName ?? file.bookName;
  useLayoutEffect(() => {
    requestedName.current = storedName;
    if (titleRef.current) titleRef.current.value = storedName;
  }, [storedName, titleRef]);

  const syncStatus = useCallback(() => {
    const state = combinedStatus(nameStatusRef.current, book.status);
    publishFileStatus(file.id, {
      state,
      status: statusMessage(state),
      nameFailed: nameStatusRef.current === 'failed',
      updatedAt: updatedAtRef.current,
      history: book.history,
    });
  }, [book, file.id]);

  // Publish initial status synchronously before paint, then follow book changes without
  // re-rendering DocumentSession or the DocumentScreen shell.
  useLayoutEffect(() => {
    syncStatus();
  }, [syncStatus]);
  useEffect(() => {
    let was = book.status;
    return book.subscribe(() => {
      if (was !== 'saved' && book.status === 'saved') updatedAtRef.current = Date.now();
      was = book.status;
      syncStatus();
    });
  }, [book, syncStatus]);
  useLayoutEffect(() => {
    flushBeforeOpenRef.current = book.checkpoint;
    return () => {
      flushBeforeOpenRef.current = undefined;
    };
  }, [book, flushBeforeOpenRef]);

  const latestName = useRef<Promise<void>>(undefined);

  const [previous] = useState(() => {
    const kept = undo.get(file.id);
    return kept !== undefined && kept.revision === book.contentRevision ? kept.history : undefined;
  });
  // A link's update in Viewing is shown and not saved (LINK-RESOLVE-003).
  const changing = useEditorState(model, file.id, previous, (action, at, ops, reverse) =>
    action === undefined
      ? book.show(ops, reverse)
      : book.edit(ops, reverse, {
          at,
          action,
          paragraph: paragraphOf(ops),
          author: currentAuthor(),
        }),
  );
  const { steps, refresh, forget } = changing;
  useLayoutEffect(() => book.showIn({ refresh, forget }), [book, refresh, forget]);
  useLayoutEffect(
    () => () => {
      if (steps.current.undos.length || steps.current.redos.length) {
        const entry = { revision: book.contentRevision, history: steps.current };
        undo.set(file.id, entry);
        book.trackUndo(entry);
      } else undo.delete(file.id);
    },
    [file.id, book, undo, steps],
  );
  const { keyboard } = changing;
  const focusEditor = useCallback(() => keyboard.current?.(), [keyboard]);
  const mode = useDocView((v) => v.mode);
  // Leaving Viewing keeps what it showed: the next edit is made over it.
  useLayoutEffect(() => {
    if (!textLocked(mode)) book.commitShown();
  }, [book, mode]);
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
  const { apply: changingApply } = changing;
  const viewingApply = useCallback<typeof changing.apply>(
    (input, options) => options?.automatic === true && changingApply(input, options),
    [changingApply],
  );
  // Commenting changes comments and nothing else.
  const commentingApply = useCallback<typeof changing.apply>(
    (input, options) =>
      (options?.automatic === true || onlyComments(Array.isArray(input) ? input : [input])) &&
      changingApply(input, options),
    [changingApply],
  );
  const editor = useMemo<Editor>(
    () =>
      textLocked(mode)
        ? {
            ...changing,
            apply: mode === 'Commenting' ? commentingApply : viewingApply,
            undo: noop,
            redo: noop,
            canUndo: false,
            canRedo: false,
          }
        : changing,
    [mode, changing, viewingApply, commentingApply],
  );
  const versionRef = useRef(editor.version);
  useLayoutEffect(() => {
    versionRef.current = editor.version;
  }, [editor.version]);
  // Shell-level EditorContext omits `version` from memo deps so DocumentScreen doesn't
  // re-render on every keystroke; `DocTabBody` inside DocumentSession still receives `editor`.
  const {
    position,
    focusEditor: editorFocus,
    apply: editorApply,
    undo: editorUndo,
    redo: editorRedo,
    steps: editorSteps,
    canUndo,
    canRedo,
    error,
    setError,
    onTravel,
    refresh: editorRefresh,
    forget: editorForget,
  } = editor;
  const shellEditor = useMemo<Editor>(
    () => ({
      model,
      documentId: file.id,
      get version() {
        return versionRef.current;
      },
      position,
      keyboard,
      focusEditor: editorFocus,
      apply: editorApply,
      undo: editorUndo,
      redo: editorRedo,
      steps: editorSteps,
      canUndo,
      canRedo,
      error,
      setError,
      onTravel,
      refresh: editorRefresh,
      forget: editorForget,
    }),
    [
      model,
      file.id,
      position,
      keyboard,
      editorFocus,
      editorApply,
      editorUndo,
      editorRedo,
      editorSteps,
      canUndo,
      canRedo,
      error,
      setError,
      onTravel,
      editorRefresh,
      editorForget,
    ],
  );
  const apply = useRef(editorApply);
  useLayoutEffect(() => {
    apply.current = editorApply;
  }, [editorApply]);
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
  const modeRef = useRef(mode);
  useLayoutEffect(() => {
    modeRef.current = mode;
  }, [mode]);
  const rename = useCallback(
    (name: string) => {
      if (titleRef.current !== null) titleRef.current.value = name;
      requestedName.current = name;
      nameStatusRef.current = 'saving';
      syncStatus();
      // A newer rename supersedes this one's status.
      const saving: Promise<void> = Promise.resolve()
        .then(() => renameWorkbook(book.session, name))
        .then(
          () => {
            updatedAtRef.current = Date.now();
            if (latestName.current === saving) {
              nameStatusRef.current = 'saved';
              syncStatus();
            }
          },
          () => {
            if (latestName.current === saving) {
              nameStatusRef.current = 'failed';
              syncStatus();
            }
          },
        );
      latestName.current = saving;
    },
    [book, titleRef, syncStatus],
  );

  const fileName = docs.find((d) => d.id === file.id)?.name ?? file.name;
  const info = useMemo<FileInfo>(
    () => ({
      id: file.id,
      get history() {
        return getFileStatus(file.id)?.history ?? book.history;
      },
      book: file.book,
      bookName: storedName,
      docs,
      flush: async () => {
        await Promise.all([book.flush(), latestName.current]);
      },
      name: fileName,
      createdAt: file.createdAt,
      get updatedAt() {
        return getFileStatus(file.id)?.updatedAt ?? updatedAtRef.current;
      },
      get status() {
        return getFileStatus(file.id)?.status ?? statusMessage(book.status);
      },
      rename,
      editName: () => titleRef.current?.focus(),
      remove: async () => {
        await Promise.all([book.flush().catch(() => undefined), latestName.current]);
        await book.session.backend.delete(file.book);
        navigate({ page: 'workspace' });
      },
      current: () => model.toJson(),
      saveNow: () => {
        if (textLocked(modeRef.current)) return;
        titleRef.current?.blur();
        void book.flush().then(
          () => showToast('Saved', instance),
          () => undefined,
        );
      },
    }),
    [
      file.id,
      file.book,
      file.createdAt,
      fileName,
      storedName,
      docs,
      book,
      model,
      rename,
      titleRef,
      navigate,
      instance,
    ],
  );
  const session = useMemo<DocSessionValues>(
    () => ({ editor, commands, info }),
    [editor, commands, info],
  );
  const frame = useMemo<DocFrameValues>(
    () => ({
      editor: shellEditor,
      commands,
      info,
      requestedName,
      nameFailed: false,
      state: 'saved',
    }),
    [shellEditor, commands, info],
  );
  // The body and the persistent controls receive the same session before the browser paints.
  useLayoutEffect(() => {
    publish(frame);
  }, [publish, frame]);
  return (
    <SessionContexts session={session}>
      <DocTabBody pending={!contentReady} />
    </SessionContexts>
  );
});
