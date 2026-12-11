import { CoreError } from '@usual-office/core';
import { type Op, type MarkChanges, type Document as LocalDocument } from '@usual-office/core/docs';
import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { useDocState } from '../doc/docState.ts';
import type { DocSelection } from '../doc/model.ts';
import { useLatest } from '../sheet/useLatest.ts';
import { useEditorInstance } from '../host.tsx';
import { canUndoAdded, undoAdded } from '../workbook/tabOps.ts';
import { EditorPosition } from './editorPosition.ts';
import { textLocked } from '../doc/review/actions.ts';
export type TravelPosition = DocSelection & { marks?: MarkChanges | undefined };
type TravelSelection = { from: TravelPosition; to: TravelPosition };
type Step = {
  ops: Op[];
  group?: string | undefined;
  selection?: TravelSelection | undefined;
};
type UndoHistory = { undos: Step[]; redos: Step[] };
export type UndoEntry = { revision: number; history: UndoHistory };
export type WorkbookUndo = Map<string, UndoEntry>;
export type ApplyOptions = {
  automatic?: boolean;
  selection?: TravelSelection | undefined;
  group?: string | undefined;
  /** Replace the edit at the top of history, applying the alternative to its original input. */
  replaceGroup?: string | undefined;
};
const HISTORY = 100;
type Refusal = { operation: Op['type']; message: string; code?: string };
export function useEditorState(
  book: LocalDocument,
  documentId: string,
  initialHistory: UndoHistory | undefined,
  /** The model changed by `ops`, `reverse` undoing them; `action` is what Show Changes keeps of
   * it, none for an update the editor made by itself while the document is only viewed, which
   * is shown and not saved (LINK-RESOLVE-003). */
  onChange: (
    action: string | undefined,
    at: number,
    ops: readonly Op[],
    reverse: readonly Op[],
  ) => void,
) {
  // The workbook's session: an undo with none of the editor's steps left takes back the tab
  // the session just added (none in a page with no session).
  const { session } = useEditorInstance();
  const docState = useDocState();
  const [version, setVersion] = useState(0);
  const [position] = useState(() => new EditorPosition());
  const keyboard = useRef<(() => void) | null>(null);

  const focusEditor = useCallback(() => keyboard.current?.(), []);
  const latestOnChange = useLatest(onChange);
  const [travelled] = useState(() => new Set<(ops: Op[], at?: TravelPosition) => void>());
  const [history, setHistory] = useState<UndoHistory>(
    initialHistory ?? {
      undos: [],
      redos: [],
    },
  );
  const steps = useRef(history);
  const [error, setError] = useState<Refusal>();
  const record = useCallback((next: UndoHistory) => {
    steps.current = next;
    setHistory(next);
  }, []);
  const commit = useCallback(
    (ops: Op[], action?: string): { reverse: Op[] } | { refused: unknown } => {
      try {
        const reverse = book.apply(ops);
        if (reverse.length)
          latestOnChange()(action ?? ops[0]?.type ?? 'Edit', Date.now(), ops, reverse);
        return { reverse };
      } catch (refused) {
        return { refused };
      }
    },
    [book, latestOnChange],
  );
  const apply = useCallback(
    (input: Op | Op[], options?: ApplyOptions): boolean => {
      if (Array.isArray(input) && input.length === 0) return true;
      const ops = Array.isArray(input) ? input : [input];
      if (options?.automatic) {
        try {
          const reverse = book.apply(ops);
          if (reverse.length) {
            latestOnChange()(
              textLocked(docState.view().mode) ? undefined : 'Update links',
              Date.now(),
              ops,
              reverse,
            );
            setVersion((v) => v + 1);
          }
          return true;
        } catch {
          return false;
        }
      }
      const { undos } = steps.current;
      const last = undos.at(-1);
      const replace = options?.replaceGroup;
      if (replace !== undefined && last?.group !== replace) return false;
      const result = commit(replace && last ? [...last.ops, ...ops] : ops, ops[0]?.type);
      if ('refused' in result) {
        const e = result.refused;
        // The engine says which operation it refused only by its message: the first is named.
        setError({
          operation: ops[0]?.type ?? 'setDoc',
          message: e instanceof Error ? e.message : String(e),
          ...(e instanceof CoreError ? { code: e.code } : {}),
        });
        return false;
      }
      setError(undefined);
      const group = options?.group ?? replace;
      const bookmark = options?.selection && {
        from: options.selection.to,
        to: options.selection.from,
      };
      // Joined to the change before, its reverse first: undone, this one is undone before that.
      const joined =
        group !== undefined && last?.group === group
          ? [
              ...undos.slice(0, -1),
              {
                ...last,
                selection: bookmark && { ...bookmark, to: last.selection?.to ?? bookmark.to },
                ops: [...result.reverse, ...last.ops],
              },
            ]
          : [...undos, { ops: result.reverse, group, selection: bookmark }].slice(-HISTORY);
      record({ undos: joined, redos: [] });
      setVersion((v) => v + 1);
      return true;
    },
    [book, commit, latestOnChange, record, docState],
  );

  const travel = useCallback(
    (direction: 'undo' | 'redo') => {
      const { undos, redos } = steps.current;
      const from = direction === 'undo' ? undos : redos;
      const entry = from.at(-1);
      if (entry === undefined) {
        if (direction === 'undo' && session) void undoAdded(session, documentId);
        return;
      }
      const result = commit(entry.ops, direction);
      if ('refused' in result) {
        // What undo would put back no longer fits the model: the history is of no more use.
        record({ undos: [], redos: [] });
        const e = result.refused;
        setError({
          operation: entry.ops[0]?.type ?? 'setDoc',
          message: e instanceof Error ? e.message : String(e),
          ...(e instanceof CoreError ? { code: e.code } : {}),
        });
        return;
      }
      const bookmark = entry.selection;
      const back = {
        ops: result.reverse,

        selection: bookmark && { from: bookmark.to, to: bookmark.from },
      };
      record(
        direction === 'undo'
          ? { undos: undos.slice(0, -1), redos: [...redos, back] }
          : { undos: [...undos, back], redos: redos.slice(0, -1) },
      );
      setError(undefined);
      setVersion((v) => v + 1);
      for (const listener of travelled) listener(entry.ops, bookmark?.to);
      focusEditor();
    },
    [commit, record, travelled, focusEditor, documentId, session],
  );

  /** Draws the model again: others' changes were applied to it. */
  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  /** Forgets the undo and redo steps: what they would put back no longer fits. */
  const forget = useCallback(() => record({ undos: [], redos: [] }), [record]);
  const undo = useCallback(() => travel('undo'), [travel]);
  const redo = useCallback(() => travel('redo'), [travel]);
  const onTravel = useCallback(
    (listener: (ops: Op[], at?: TravelPosition) => void) => {
      travelled.add(listener);
      return () => {
        travelled.delete(listener);
      };
    },
    [travelled],
  );
  const canUndo = history.undos.length > 0 || (!!session && canUndoAdded(session, documentId));
  const canRedo = history.redos.length > 0;

  return useMemo(
    () => ({
      model: book,
      documentId,
      version,
      position,
      keyboard,

      focusEditor,
      apply,
      undo,
      redo,
      steps,
      canUndo,
      canRedo,
      error,
      setError,
      onTravel,
      refresh,
      forget,
    }),
    [
      book,
      documentId,
      version,
      position,
      focusEditor,
      apply,
      undo,
      redo,
      canUndo,
      canRedo,
      error,
      onTravel,
      refresh,
      forget,
    ],
  );
}
export type Editor = ReturnType<typeof useEditorState>;
// Commands shared by controls that do not display the edit history or version.
export type EditorCommands = Pick<
  Editor,
  'documentId' | 'model' | 'focusEditor' | 'apply' | 'setError'
>;
export const EditorCommandContext = createContext<EditorCommands | null>(null);
export function useEditorCommands() {
  const commands = useContext(EditorCommandContext);
  if (!commands) throw new Error('Document editor is closed');
  return commands;
}
export const EditorContext = createContext<Editor | null>(null);
export function useEditor() {
  const editor = useContext(EditorContext);
  if (!editor) throw new Error('Document editor is closed');
  return editor;
}
