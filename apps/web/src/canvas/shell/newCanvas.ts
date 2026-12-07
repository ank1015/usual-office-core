// New Canvas (CANVAS-IO-001): the workbook's Add menu and File › New add an empty canvas tab,
// "Canvas N", after the last tab.
import { Canvas } from '@usual-office/core/canvas';

import { addCanvas } from '../../storage.ts';

export function addBlankCanvas(book: string) {
  using blank = Canvas.create();
  return addCanvas(book, blank.toJson({ assetData: false }));
}
