// Commits (CANVAS-EDIT-004): the runtime never stores anything itself. A gesture that finishes in
// the frame sends `uo:commit` with the operations that record it; `basis` counts them, so a render
// older than the latest commit is ignored.

import type { FrameOp } from '../protocol.ts';
import { emit } from './channel.ts';

let frame = '';
let basis = 0;
/** The basis of the last render shown. */
let shown = 0;
const flushers = new Set<() => void>();

export function setFrame(id: string, start: number): void {
  frame = id;
  basis = start;
  shown = start;
}

/** The frame the runtime's operations name. */
export function frameId(): string {
  return frame;
}

/** A join key for this frame: `<kind>:<frame>:<rest>`. */
export function joinKey(kind: string, rest: string): string {
  return `${kind}:${frame}:${rest}`;
}

export function commit(ops: FrameOp[], join: string | null = null, discrete = false): void {
  if (ops.length === 0) return;
  emit({ type: 'uo:commit', ops, basis, join, discrete });
  basis += 1;
}

/** Whether a render with this basis is as new as the runtime's own work. */
export function current(renderBasis: number): boolean {
  return renderBasis >= basis;
}

/** A render with this basis was shown. */
export function rendered(renderBasis: number): void {
  shown = renderBasis;
}

/** Whether every commit sent has come back in a render shown since (none is on its way). */
export function echoed(): boolean {
  return shown >= basis;
}

/** Registers work that sends a pending commit when flushed (settle, app chords). */
export function addFlusher(flush: () => void): void {
  flushers.add(flush);
}

/** Sends every pending commit now. */
export function flushAll(): void {
  for (const flush of flushers) flush();
}
