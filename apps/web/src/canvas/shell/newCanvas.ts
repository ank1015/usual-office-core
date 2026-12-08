// New Canvas (CANVAS-IO-001) and New HTML Page (HTML-TAB-001): the workbook's Add menu and
// File › New add an empty canvas tab, "Canvas N", or an empty HTML tab, "HTML N", after the last
// tab.
import { Canvas } from '@usual-office/core/canvas';

import { addCanvas, addHtmlTab } from '../../storage.ts';
import { localAuthor } from '../session.ts';

export function addBlankCanvas(book: string) {
  using blank = Canvas.create();
  return addCanvas(book, blank.toJson({ assetData: false }));
}

export function addBlankHtml(book: string) {
  using blank = Canvas.createHtml({ author: localAuthor('You'), at: Date.now() });
  return addHtmlTab(book, blank.toJson({ assetData: false }));
}
