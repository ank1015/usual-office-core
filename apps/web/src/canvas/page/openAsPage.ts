// Open as HTML Tab (HTML-TAB-002): a copy of one frame becomes a new HTML tab right after the
// canvas's tab, which then shows. The frame stays on the canvas; the two are not linked.
import { showToast } from '../../editor/toast.tsx';
import { navigate } from '../../route.ts';
import { addHtmlTab } from '@usual-office/session/indexeddb';
import { workbookOf } from '../assets/workbook.ts';
import type { CanvasSession } from '../session.ts';

/** Whether a frame can be opened as an HTML tab: a canvas tab's frame, not a lone shape. */
export function canOpenAsPage(session: CanvasSession, frame: string | undefined): boolean {
  if (session.page || !frame || !workbookOf(session)) return false;
  const entry = session.mirror.frames.find((f) => f.id === frame);
  return !!entry && !entry.standalone;
}

export async function openAsPage(session: CanvasSession, frame: string): Promise<void> {
  const workbook = workbookOf(session);
  const entry = session.mirror.frames.find((f) => f.id === frame);
  if (!workbook || !entry) return;
  try {
    using page = session.canvas.htmlPage(frame, { author: session.author, at: Date.now() });
    const bytes = new Map(page.assets().map((a) => [a.id, page.assetBytes(a.id)] as const));
    const tab = await addHtmlTab(workbook.book, page.toJson({ assetData: false }), bytes, {
      after: workbook.tab,
      name: entry.name,
    });
    navigate({ page: 'doc', book: workbook.book, id: tab.id });
  } catch (error) {
    showToast(`The HTML tab wasn't made: ${error instanceof Error ? error.message : error}`);
  }
}
