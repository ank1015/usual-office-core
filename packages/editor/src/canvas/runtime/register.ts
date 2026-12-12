// oxlint-disable-next-line typescript/triple-slash-reference -- a project that compiles this file needs the virtual module's type, which only a declaration file can give
/// <reference path="./virtual.d.ts" />
// The frame scripts' part of the editor: hands the built scripts to the frame host, the player
// and the exports.

import { exported, frame, prototype } from 'virtual:canvas-runtime';
import { setFrameRuntime } from '../frames/runtime.ts';
import { setExportRuntime } from '../io/exportRuntime.ts';
import { setProtoRuntime } from '../prototype/protoRuntime.ts';

const attribute = (value: string) => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;');

/** A runtime slot (CANVAS-EL-009) holding the script at `url`, never inline, so a frame runs it
 * under a page's policy that allows its own scripts and no inline ones. A script with `src` and
 * neither `async` nor `defer` runs before the parser goes on, so it is still the first script of
 * the frame (CANVAS-EDIT-001). */
const slot = (url: string) => `<script data-uo-runtime src="${attribute(url)}"></script>`;

/** The runtime slot of the render form (CANVAS-EL-009). */
export const RUNTIME_SLOT = slot(frame);

export function register(): void {
  setFrameRuntime(RUNTIME_SLOT);
  setProtoRuntime(slot(prototype));
  setExportRuntime(slot(exported));
}
