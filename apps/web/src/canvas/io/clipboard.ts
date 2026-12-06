// Edit › Cut, Copy, Paste, Paste Over and Paste to Replace (CANVAS-IO-017, the stage's Edit
// menu). Copied elements (CANVAS-EDIT-039, CANVAS-STAGE-035) are their parts': they add a
// handler, which is asked first. Frames are this part's, and a paste nobody else takes is an
// import (CANVAS-IO-012).
//
// The stage hands the browser's copy, cut and paste events to `handleClipboardEvent`; the
// menu's items, which have no such event, use the async Clipboard API.

import { showToast } from '../../editor/toast.tsx';
import type { ActionContext } from '../actions.ts';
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

export type ClipboardKind = 'copy' | 'cut' | 'paste';

/** What a part's handler gets: the command, the session, and the clipboard's data. */
export type ClipboardRequest = {
  kind: ClipboardKind;
  session: CanvasSession;
  /** The event's data; for a menu Paste, what was read from the clipboard. */
  data: DataTransfer;
};

/** A part's handler: true when it took the command (and, for copy and cut, filled `data`). */
export type ClipboardHandler = (request: ClipboardRequest) => boolean;

const handlers: ClipboardHandler[] = [];

/** Adds a handler asked before the frame clipboard and imports; gives its removal. */
export function addClipboardHandler(handler: ClipboardHandler): () => void {
  handlers.push(handler);
  return () => {
    const at = handlers.indexOf(handler);
    if (at >= 0) handlers.splice(at, 1);
  };
}

const framesChosen = (session: CanvasSession) =>
  session.view.selection.length > 0 && !session.view.picked?.elements.length;

function fill(data: DataTransfer, copied: Copied) {
  data.setData('text/html', copied.html);
  data.setData('text/plain', copied.text);
}

/** Copied frames, else files, SVG or HTML text; reads `data` before returning. */
function pasteNow(session: CanvasSession, data: DataTransfer, how: PasteHow): boolean {
  const html = data.getData('text/html');
  if (html && clipboardToken(html) !== undefined) {
    void pasteFrames(session, html, how);
    return true;
  }
  return importPasted(session, data);
}

/**
 * The browser's copy, cut and paste events on the stage. Calls `preventDefault` when it took the
 * event; leaves events in fields alone.
 */
export function handleClipboardEvent(session: CanvasSession, event: ClipboardEvent): boolean {
  const data = event.clipboardData;
  if (!data) return false;
  const kind = event.type as ClipboardKind;
  if (kind === 'paste') {
    const took =
      handlers.some((handler) => handler({ kind, session, data })) ||
      pasteNow(session, data, { kind: 'center', at: stageCenter(session) });
    if (took) event.preventDefault();
    return took;
  }
  if (handlers.some((handler) => handler({ kind, session, data }))) {
    event.preventDefault();
    return true;
  }
  if (!framesChosen(session)) return false;
  const copied = kind === 'cut' ? cutFrames(session) : copyFrames(session);
  if (!copied) return false;
  fill(data, copied);
  event.preventDefault();
  return true;
}

// --- The menu's items -------------------------------------------------------------------

/** Copy or Cut from the menu: the clipboard is written through the async API. */
export async function copyCommand(cx: ActionContext, kind: 'copy' | 'cut') {
  const { session } = cx;
  const data = new DataTransfer();
  let copied: Copied | undefined;
  if (!handlers.some((handler) => handler({ kind, session, data }))) {
    if (!framesChosen(session)) return;
    copied = kind === 'cut' ? cutFrames(session) : copyFrames(session);
    if (!copied) return;
    fill(data, copied);
  }
  const item: Record<string, Blob> = {};
  for (const type of data.types) item[type] = new Blob([data.getData(type)], { type });
  try {
    await navigator.clipboard.write([new ClipboardItem(item)]);
    await copied?.saved;
  } catch (failure) {
    showToast(failure instanceof Error ? failure.message : String(failure));
  }
}

/** What the system clipboard holds, as clipboard data (HTML read unsanitized where allowed). */
async function readClipboard(): Promise<DataTransfer> {
  const data = new DataTransfer();
  const read = navigator.clipboard.read as (options?: {
    unsanitized?: string[];
  }) => Promise<ClipboardItems>;
  let items: ClipboardItems;
  try {
    items = await read.call(navigator.clipboard, { unsanitized: ['text/html'] });
  } catch {
    items = await navigator.clipboard.read();
  }
  for (const item of items) {
    for (const type of item.types) {
      const blob = await item.getType(type);
      if (type === 'text/html' || type === 'text/plain') data.setData(type, await blob.text());
      else data.items.add(new File([blob], '', { type }));
    }
  }
  return data;
}

/** Paste, Paste Over and Paste to Replace from the menu (or a key with no paste event). */
export async function pasteCommand(cx: ActionContext, kind: 'paste' | 'over' | 'replace') {
  const { session } = cx;
  let data: DataTransfer;
  try {
    data = await readClipboard();
  } catch (failure) {
    showToast(failure instanceof Error ? failure.message : String(failure));
    return;
  }
  const how: PasteHow =
    kind === 'replace'
      ? { kind: 'replace' }
      : kind === 'over'
        ? { kind: 'center', at: selectionCenter(session) ?? stageCenter(session) }
        : cx.point
          ? { kind: 'topLeft', at: cx.point }
          : { kind: 'center', at: stageCenter(session) };
  if (kind === 'paste') {
    if (!handlers.some((handler) => handler({ kind, session, data }))) pasteNow(session, data, how);
    return;
  }
  const html = data.getData('text/html');
  if (html && clipboardToken(html) !== undefined) await pasteFrames(session, html, how);
}
