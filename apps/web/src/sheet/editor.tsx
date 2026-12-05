import { type Op, type Workbook, type Envelope, type Applied, CoreError } from '@usual-office/core';
import { createContext, useContext, useState, useRef } from 'react';
import type { DocSelection } from '../doc/model.ts';
import { TabPosition } from './tabPosition.ts';
import { envelope } from './changes.ts';
type TravelSelection = { from: DocSelection; to: DocSelection };
type Step = {
  ops: Op[];
  sheet: string;
  group?: string | undefined;
  selection?: TravelSelection | undefined;
};
export type ApplyOptions = { selection?: TravelSelection | undefined; group?: string | undefined };
const HISTORY = 100;
type Refusal = { operation: Op['type']; message: string; code?: string };
export function useEditorState(
  book: Workbook,
  handlers: { onChange: (change: { envelope: Envelope; applied: Applied }) => void },
) {
  const sheet = book.sheets()[0]?.id ?? '';
  const [version, setVersion] = useState(0);
  const [position] = useState(() => new TabPosition());
  const keyboard = useRef<(() => void) | null>(null);
  const cellInput = useRef<HTMLTextAreaElement>(null);
  const focusGrid = () => keyboard.current?.();
  const [travelled] = useState(() => new Set<(ops: Op[], at?: DocSelection) => void>());
  const [history, setHistory] = useState<{ undos: Step[]; redos: Step[] }>({
    undos: [],
    redos: [],
  });
  const steps = useRef(history);
  const [error, setError] = useState<Refusal>();
  function record(next: typeof history) {
    steps.current = next;
    setHistory(next);
  }
  function commit(ops: Op[], undo = false): { applied: Applied } | { refused: unknown } {
    const change = envelope(ops, undo);
    try {
      const applied = book.applyEnvelope(change);
      handlers.onChange({ envelope: change, applied });
      return { applied };
    } catch (refused) {
      return { refused };
    }
  }
  function apply(input: Op | Op[], options?: ApplyOptions): boolean {
    if (Array.isArray(input) && input.length === 0) return true;
    // A table grows when typed directly below or right of it.
    const ops = Array.isArray(input) ? input : [input];
    const result = commit(ops);
    if ('refused' in result) {
      const e = result.refused;
      // The engine says which operation it refused only by its message: the first is named.
      setError({
        operation: ops[0]?.type ?? 'setCell',
        message: e instanceof Error ? e.message : String(e),
        ...(e instanceof CoreError ? { code: e.code } : {}),
      });
      return false;
    }
    // Clicking Add sheet can submit a rename first. A successful add must not hide its refusal.
    setError(undefined);
    const { undos } = steps.current;
    const last = undos.at(-1);
    const group = options?.group;
    const bookmark = options?.selection && {
      from: options.selection.to,
      to: options.selection.from,
    };
    // Joined to the change before, its reverse first: undone, this one is undone before that.
    const joined =
      group !== undefined && last?.group === group && last.sheet === sheet
        ? [
            ...undos.slice(0, -1),
            {
              ...last,
              selection: bookmark && { ...bookmark, to: last.selection?.to ?? bookmark.to },
              ops: [...result.applied.reverse, ...last.ops],
            },
          ]
        : [...undos, { ops: result.applied.reverse, sheet, group, selection: bookmark }].slice(
            -HISTORY,
          );
    record({ undos: joined, redos: [] });
    setVersion((v) => v + 1);
    return true;
  }

  function travel(direction: 'undo' | 'redo') {
    const { undos, redos } = steps.current;
    const from = direction === 'undo' ? undos : redos;
    const entry = from.at(-1);
    if (entry === undefined) return;
    const result = commit(entry.ops, direction === 'undo');
    if ('refused' in result) {
      // What undo would put back no longer fits the workbook: the history is of no more use.
      record({ undos: [], redos: [] });
      const e = result.refused;
      setError({
        operation: entry.ops[0]?.type ?? 'restore',
        message: e instanceof Error ? e.message : String(e),
        ...(e instanceof CoreError ? { code: e.code } : {}),
      });
      return;
    }
    const bookmark = entry.selection;
    const back = {
      ops: result.applied.reverse,
      sheet: bookmark ? entry.sheet : sheet,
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
    focusGrid();
  }

  return {
    workbook: book,
    sheet,
    version,
    position,
    keyboard,
    cellInput,
    focusGrid,
    apply,
    undo: () => travel('undo'),
    redo: () => travel('redo'),
    canUndo: history.undos.length > 0,
    canRedo: history.redos.length > 0,
    error,
    setError,
    onTravel: (listener: (ops: Op[], at?: DocSelection) => void) => {
      travelled.add(listener);
      return () => {
        travelled.delete(listener);
      };
    },
  };
}
export type Editor = ReturnType<typeof useEditorState>;
export const EditorContext = createContext<Editor | null>(null);
export function useEditor() {
  const editor = useContext(EditorContext);
  if (!editor) throw new Error('Document editor is closed');
  return editor;
}
