// New Canvas (CANVAS-IO-001) and New HTML Page (HTML-TAB-001): the workbook's Add menu and
// File › New add an empty canvas tab, "Canvas N", or an empty HTML tab, "HTML N", after the last
// tab of the editor's workbook.
import { load } from '@usual-office/core';
import { Canvas } from '@usual-office/core/canvas';
import type { Session } from '@usual-office/session';

import { addCanvas, addHtmlTab } from '../../workbook/tabOps.ts';
import { localAuthor } from '../session.ts';

/** Adds an empty canvas tab; answers it. */
export async function addBlankCanvas(session: Session) {
  await load({ engines: ['canvas'] });
  using blank = Canvas.create();
  return addCanvas(session, blank.toJson({ assetData: false }));
}

/** Adds an empty HTML tab; answers it. */
export async function addBlankHtml(session: Session) {
  await load({ engines: ['canvas'] });
  using blank = Canvas.createHtml({ author: localAuthor('You'), at: Date.now() });
  return addHtmlTab(session, blank.toJson({ assetData: false }));
}
