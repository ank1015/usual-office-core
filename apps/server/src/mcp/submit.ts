import { type Envelope, Workbook } from '@usual-office/core';
import { inPlace } from '@usual-office/core/moving';

/** What happened to a change: placed in the workbook's order (seen live by all), or refused. */
export type Submitted =
  { placed: true; seq: number } | { placed: false; code: string; message: string };

export interface ScriptTarget {
  /** The changes placed after `version`, in order, at most `MAX_SINCE`. */
  since(version: number): Promise<Envelope[]>;
  /** Places an editor's change and publishes its cursor only if the base is still current. */
  submit(envelope: Envelope, base: number): Promise<Submitted>;
}

/** Places the operations made by a script on the copy it opened. */
export async function submitScriptChange(
  target: ScriptTarget,
  envelope: Envelope,
  base: number,
  file: string,
): Promise<Submitted> {
  const result = await target.submit(envelope, base);
  if (result.placed || result.code !== 'stale') return result;

  // Catch up once. If another writer wins the race again, the caller gets a stale refusal.
  const changes = await target.since(base);
  if (changes.length === 0) return result;
  using book = Workbook.fromJson(file);
  let ops = envelope.ops;
  for (const past of changes) {
    if (!inPlace(past.ops)) [ops] = book.transformSequences(ops, past.ops);
    // All of its targets disappeared. The stale refusal tells the script nothing was placed.
    if (ops.length === 0) return result;
    book.applyEnvelope(past);
  }
  return target.submit({ ...envelope, ops }, base + changes.length);
}
