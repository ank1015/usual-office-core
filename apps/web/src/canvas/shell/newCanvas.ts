import { load } from '@usual-office/core';
// New Canvas (CANVAS-IO-001) and New HTML Page (HTML-TAB-001): the workbook's Add menu and
// File › New add an empty canvas tab, "Canvas N", or an empty HTML tab, "HTML N", after the last
// tab.
import { Canvas } from '@usual-office/core/canvas';

import { addCanvas, addHtmlTab } from '@usual-office/session/indexeddb';
import { localAuthor } from '../session.ts';

export async function addBlankCanvas(book: string) {
  await load({ engines: ['canvas'] });
  using blank = Canvas.create();
  return addCanvas(book, blank.toJson({ assetData: false }));
}

export async function addBlankHtml(book: string) {
  await load({ engines: ['canvas'] });
  using blank = Canvas.createHtml({ author: localAuthor('You'), at: Date.now() });
  return addHtmlTab(book, blank.toJson({ assetData: false }));
}
