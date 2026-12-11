import { load } from '@usual-office/core';
// New Presentation (SLIDES-TAB-003) and opening a PowerPoint file (SLIDES-TAB-005): a slides
// tab made from a deck, its pictures' bytes put in the workbook's asset store.

import { Deck } from '@usual-office/core/slides';

import { addSlides, createSlidesWorkbook } from '@usual-office/session/indexeddb';
import { leftOutNote } from './export/leftOut.ts';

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
export async function addBlankSlides(book: string) {
  await load({ engines: ['slides'] });
  using deck = Deck.create();
  return addSlides(book, deck.toJson({ assetData: false }));
}

/** Opens a PowerPoint file: a workbook of its own named after it, or a tab of `destination`. */
export async function importPowerPoint(file: File, destination?: string) {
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
  if (destination)
    return addSlides(destination, deck.toJson({ assetData: false }), bytesOf(deck), name, note);
  return createSlidesWorkbook(deck, name, note);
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
