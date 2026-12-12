// The script a page loads (`embed.js`): `UsualOffice` on the page and `<usual-office-workbook>`
// defined. Nothing of the editor loads until an editor is made.

// The editor's styles and fonts, in the one stylesheet the build makes (embed.css).
import '@usual-office/editor/fonts.css';
import '@usual-office/editor/style.css';
import './embed.css';

import { besideScript } from './assets.ts';
import { defineElement } from './element.ts';
import { frame } from './frame.ts';
import { mount } from './mount.tsx';

// Read from a variable: Vite takes `new URL(…, import.meta.url)` for a file of the build.
const script = import.meta.url;
besideScript(script);

const UsualOffice = { mount, frame, defineElement };

declare global {
  var UsualOffice: typeof import('./embed.ts').default;
}
globalThis.UsualOffice = UsualOffice;
defineElement();

export default UsualOffice;
export { mount, frame, defineElement };
