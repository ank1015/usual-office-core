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
  useSyncExternalStore,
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
import { type FileInfo, FileInfoContext } from '../editor/fileInfo.ts';
import { resetDocumentHosts } from '../editor/ribbon/hosts.tsx';
import { SearchBox } from '../editor/ribbon/SearchBox.tsx';
import { Tooltips } from '../editor/ribbon/Tooltips.tsx';
import { showToast } from '../editor/toast.tsx';
import { navigate, useRoute } from '../route.ts';
import {
  deleteWorkbook,
  type FileRecord,
  renameWorkbook,
  type StoredDocument,
} from '../storage.ts';
import { paragraphOf } from './changes/history.ts';
import { resetDocView, useDocView } from './docState.ts';
import { DocTabBody, DocTabRibbon, DocTabStatus } from './DocTab.tsx';
import { DocumentBook } from './DocumentBook.ts';
import { resetFind } from './findState.ts';
import { selectBand } from './table/commands.ts';

export {
  DocTabBody,
  DocTabRibbon,
  DocTabStatus,
  DocumentBook,
  resetDocView,
  resetDocumentHosts,
  resetFind,
  SearchBox,
  Tooltips,
};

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
  const model = book.model;
  const requestedName = useRef(file.bookName);
  // What the File menu shows of the file: its name and when it last changed.
  const [updatedAt, setUpdatedAt] = useState(file.updatedAt);
  const [nameStatus, setNameStatus] = useState<DocStatus>('saved');
  const storedName = docs[0]?.bookName ?? file.bookName;
  useLayoutEffect(() => {
    requestedName.current = storedName;
    if (titleRef.current) titleRef.current.value = storedName;
  }, [storedName, titleRef]);
  // The content's status and history, as the workbook's log has them (CHANGE-LOG-007).
  useSyncExternalStore(book.subscribe, book.version);
  useEffect(() => {
    let was = book.status;
    return book.subscribe(() => {
      if (was !== 'saved' && book.status === 'saved') setUpdatedAt(Date.now());
      was = book.status;
    });
  }, [book]);
  useLayoutEffect(() => {
    flushBeforeOpenRef.current = book.checkpoint;
    return () => {
      flushBeforeOpenRef.current = undefined;
    };
  }, [book, flushBeforeOpenRef]);

  const latestName = useRef<Promise<void>>(undefined);
  const content = book.status;
  const state: DocStatus =
    nameStatus === 'failed' || content === 'failed'
      ? 'failed'
      : nameStatus === 'saving' || content === 'saving'
        ? 'saving'
        : 'saved';
  const message =
    state === 'failed' ? 'Not saved' : state === 'saving' ? 'Saving…' : 'Saved to this device';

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
    if (mode !== 'Viewing') book.commitShown();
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
  function rename(name: string) {
    if (titleRef.current !== null) titleRef.current.value = name;
    requestedName.current = name;
    setNameStatus('saving');
    // A newer rename supersedes this one's status.
    const saving: Promise<void> = renameWorkbook(file.book, name).then(
      () => {
        setUpdatedAt(Date.now());
        if (latestName.current === saving) setNameStatus('saved');
      },
      () => {
        if (latestName.current === saving) setNameStatus('failed');
      },
    );
    latestName.current = saving;
  }

  const info: FileInfo = {
    id: file.id,
    history: book.history,
    book: file.book,
    bookName: storedName,
    docs,
    flush: async () => {
      await Promise.all([book.flush(), latestName.current]);
    },
    name: docs.find((d) => d.id === file.id)?.name ?? file.name,
    createdAt: file.createdAt,
    updatedAt,
    status: message,
    rename,
    editName: () => titleRef.current?.focus(),
    remove: async () => {
      await Promise.all([book.flush().catch(() => undefined), latestName.current]);
      await deleteWorkbook(file.book);
      navigate({ page: 'workspace' });
    },
    current: () => model.toJson(),
    saveNow: () => {
      if (mode === 'Viewing') return;
      titleRef.current?.blur();
      void book.flush().then(
        () => showToast('Saved'),
        () => undefined,
      );
    },
  };
  const session = { editor, commands, info };
  // The body and the persistent controls receive the same session before the browser paints.
  useLayoutEffect(() => {
    publish({ ...session, requestedName, nameFailed: nameStatus === 'failed', state });
  });
  return (
    <SessionContexts session={session}>
      <DocTabBody pending={!contentReady} />
    </SessionContexts>
  );
});
