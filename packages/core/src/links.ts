// `@usual-office/core/links`: data links between a workbook's tabs. A link names its source by
// workbook (`file`), tab (`part`) and place (`at`: an anchor, or a range of a sheet); the source's
// engine gives the value (`EngineHandle.linkValue`). A host that follows links across workbooks
// does so with a resolver of its own (the session's `links` option).

import type { LinkError, LinkReference, LinkValue } from '../wasm-book/usual_wasm_book.js';
import { CoreError } from './errors.ts';
import type { Workbook } from './workbook.ts';

export type {
  LinkAddress,
  LinkError,
  LinkReference,
  LinkState,
  LinkValue,
} from '../wasm-book/usual_wasm_book.js';

/** A link followed: its value, or why there is none. */
export type Resolution = { value?: LinkValue; error?: LinkError };

/**
 * The value a link gives in `workbook`, read from the engine mounted at its tab now. A link to
 * another workbook than `file` (when given), or to a tab that is not there or not open, is
 * `missingFile`; to a place the tab does not have, `missingAddress`; to a tab that is no source
 * of links (a deck), `wrongKind`. Never throws for a link that does not resolve.
 */
export function resolveLink(
  workbook: Workbook,
  ref: LinkReference,
  options: { file?: string } = {},
): Resolution {
  if (options.file !== undefined && ref.file !== options.file) return { error: 'missingFile' };
  if (ref.part === undefined) return { error: 'missingFile' };
  try {
    return { value: workbook.linkValue(ref.part, ref.at) as LinkValue };
  } catch (error) {
    if (!(error instanceof CoreError)) throw error;
    switch (error.code) {
      case 'not_found':
        return { error: 'missingFile' };
      case 'wrongKind':
      case 'invalid_value':
        return { error: 'wrongKind' };
      default:
        return { error: 'missingAddress' };
    }
  }
}
