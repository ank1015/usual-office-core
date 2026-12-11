// New Presentation (SLIDES-TAB-003) and opening a PowerPoint file (SLIDES-TAB-005): a slides
// tab made from a deck, its pictures' bytes put in the workbook's asset store.

import { load } from '@usual-office/core';
import type { Backend } from '@usual-office/core/backend';
import { Deck } from '@usual-office/core/slides';
import type { Session } from '@usual-office/session';

import { createSlidesWorkbook } from '../workbook/create.ts';
import { addSlides } from '../workbook/tabOps.ts';
import { leftOutNote } from './export/leftOut.ts';

/** Where an opened file goes: a new workbook of the backend, or a tab of the workbook `into`.
 * (file/destination.ts's `Destination`.) */
export type Destination = { backend: Backend; into?: Session | undefined };

/** The file name endings a PowerPoint file opens from (SLIDES-PPTX-001). */
export const PPTX_EXTENSIONS = ['.pptx', '.pptm', '.potx', '.potm', '.ppsx', '.ppsm'];

export const isPowerPointFile = (name: string) =>
  PPTX_EXTENSIONS.some((ext) => name.toLowerCase().endsWith(ext));

function bytesOf(deck: Deck): Map<string, Uint8Array> {
  const out = new Map<string, Uint8Array>();
  for (const { id } of deck.assets()) {
    const bytes = deck.assetBytes(id);
    if (bytes) out.set(id, bytes);
  }
  return out;
}

/** Adds "Slides N" with a new deck's one title slide after the workbook's last tab. */
export async function addBlankSlides(session: Session) {
  await load({ engines: ['slides'] });
  using deck = Deck.create();
  return addSlides(session, deck.toJson({ assetData: false }));
}

/** Opens a PowerPoint file: a workbook of its own named after it, or a tab of `to.into`.
 * Answers the workbook and the tab to show. */
export async function importPowerPoint(
  file: File,
  to: Destination,
): Promise<{ book: string; id: string }> {
  const [buf] = await Promise.all([
    file.arrayBuffer(),
    load({ engines: ['io'] }),
    load({ engines: ['slides'] }),
    load({ engines: ['book'] }),
  ]);
  const bytes = new Uint8Array(buf);
  using deck = Deck.fromPptx(bytes);
  const name = file.name.replace(/\.[^.]+$/, '').trim() || 'Presentation';
  const note = leftOutNote(deck.importReport());
  if (to.into) {
    const tab = await addSlides(
      to.into,
      deck.toJson({ assetData: false }),
      bytesOf(deck),
      name,
      note,
    );
    return { book: to.into.id, id: tab.id };
  }
  return createSlidesWorkbook(to.backend, deck, name, note);
}

/** The tab's deck as a .pptx download. */
export async function downloadPowerPoint(deck: Deck, name: string) {
  await load({ engines: ['io'] });
  const bytes = deck.toPptx();
  const blob = new Blob([bytes.slice()], {
    type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${name || 'Presentation'}.pptx`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
