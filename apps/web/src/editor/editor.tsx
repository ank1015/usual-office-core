import {
  type Op,
  type MarkChanges,
  type Document as LocalDocument,
  CoreError,
} from '@usual-office/core';
import { createContext, useContext, useState, useRef } from 'react';
import { docView } from '../doc/docState.ts';
import type { DocSelection } from '../doc/model.ts';
import { EditorPosition } from './editorPosition.ts';
export type TravelPosition = DocSelection & { marks?: MarkChanges | undefined };
type TravelSelection = { from: TravelPosition; to: TravelPosition };
type Step = {
  ops: Op[];
  group?: string | undefined;
  selection?: TravelSelection | undefined;
};
type UndoHistory = { undos: Step[]; redos: Step[] };
export type WorkbookUndo = Map<string, { content: string; history: UndoHistory }>;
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
  onChange: (action: string, at: number, ops: readonly Op[]) => void,
) {
  const [version, setVersion] = useState(0);
  const [position] = useState(() => new EditorPosition());
  const keyboard = useRef<(() => void) | null>(null);

  const focusEditor = () => keyboard.current?.();
  const [travelled] = useState(() => new Set<(ops: Op[], at?: TravelPosition) => void>());
  const [history, setHistory] = useState<UndoHistory>(
    initialHistory ?? {
      undos: [],
      redos: [],
    },
  );
  const steps = useRef(history);
  const [error, setError] = useState<Refusal>();
  function record(next: typeof history) {
    steps.current = next;
    setHistory(next);
  }
  function commit(ops: Op[], action?: string): { reverse: Op[] } | { refused: unknown } {
    try {
      const reverse = book.apply(ops);
      if (reverse.length) onChange(action ?? ops[0]?.type ?? 'Edit', Date.now(), ops);
      return { reverse };
    } catch (refused) {
      return { refused };
    }
  }
  function apply(input: Op | Op[], options?: ApplyOptions): boolean {
    if (Array.isArray(input) && input.length === 0) return true;
    const ops = Array.isArray(input) ? input : [input];
    if (options?.automatic) {
      try {
        const reverse = book.apply(ops);
        if (reverse.length) {
          if (docView().mode !== 'Viewing') onChange('Update links', Date.now(), ops);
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
  }

  function travel(direction: 'undo' | 'redo') {
    const { undos, redos } = steps.current;
    const from = direction === 'undo' ? undos : redos;
    const entry = from.at(-1);
    if (entry === undefined) return;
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
  }

  return {
    model: book,
    documentId,
    version,
    position,
    keyboard,

    focusEditor,
    apply,
    undo: () => travel('undo'),
    redo: () => travel('redo'),
    steps,
    canUndo: history.undos.length > 0,
    canRedo: history.redos.length > 0,
    error,
    setError,
    onTravel: (listener: (ops: Op[], at?: TravelPosition) => void) => {
      travelled.add(listener);
      return () => {
        travelled.delete(listener);
      };
    },
  };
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
