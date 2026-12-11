// oxlint-disable-next-line typescript/triple-slash-reference -- a project that compiles this file needs the virtual module's type, which only a declaration file can give
/// <reference path="./virtual.d.ts" />
// The frame runtime's part of the editor: hands the built script to the frame host.

import script from 'virtual:canvas-runtime';
import { setFrameRuntime } from '../frames/runtime.ts';

/** The runtime slot of the render form (CANVAS-EL-009). */
export const RUNTIME_SLOT = `<script data-uo-runtime>${script}</script>`;

export function register(): void {
  setFrameRuntime(RUNTIME_SLOT);
}
