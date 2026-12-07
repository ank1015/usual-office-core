// What Edit › Cut, Copy, Paste, Paste Over and Paste to Replace do with frames and files
// (CANVAS-IO-017, -012, -016). The commands are the editing part's (CANVAS-EDIT-039), which
// calls these when frames are selected, or when a paste holds copied frames, files, SVG or an
// HTML file's text.

import type { CanvasSession } from '../session.ts';
import { stageCenter } from './context.ts';
import {
  type Copied,
  type PasteHow,
  clipboardToken,
  copyFrames,
  cutFrames,
  pasteFrames,
  selectionCenter,
} from './frameClipboard.ts';
import { importPasted } from './importCommands.ts';

/**
 * Copy or Cut of the selected frames into clipboard data (a copy event's, or one to write with
 * the async Clipboard API). False when no frame is selected.
 */
export function copyFramesTo(session: CanvasSession, data: DataTransfer, cut = false): boolean {
  if (session.view.selection.length === 0) return false;
  const copied: Copied | undefined = cut ? cutFrames(session) : copyFrames(session);
  if (!copied) return false;
  data.setData('text/html', copied.html);
  data.setData('text/plain', copied.text);
  return true;
}

/** Whether clipboard HTML holds copied frames. */
export const holdsFrames = (data: DataTransfer) => {
  const html = data.getData('text/html');
  return html !== '' && clipboardToken(html) !== undefined;
};

/** Where a paste puts copied frames: Paste, Paste Over or Paste to Replace. */
export function pasteHow(
  session: CanvasSession,
  kind: 'paste' | 'over' | 'replace',
  point?: { x: number; y: number },
): PasteHow {
  if (kind === 'replace') return { kind: 'replace' };
  if (kind === 'over')
    return { kind: 'center', at: selectionCenter(session) ?? stageCenter(session) };
  return point ? { kind: 'topLeft', at: point } : { kind: 'center', at: stageCenter(session) };
}

/**
 * A paste of copied frames, else of files, SVG text or an HTML file's text (an import).
 * Reads `data` before it returns; false when it holds none of these.
 */
export function pasteData(
  session: CanvasSession,
  data: DataTransfer,
  how: PasteHow = pasteHow(session, 'paste'),
): boolean {
  if (holdsFrames(data)) {
    void pasteFrames(session, data.getData('text/html'), how);
    return true;
  }
  if (how.kind === 'replace') return false;
  return importPasted(session, data);
}
