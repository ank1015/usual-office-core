// `@usual-office/embed`: the editor for any page (docs/vision.md, layer 5). With a bundler, import
// it; without one, `embed.js` is the same as one script tag (`UsualOffice` on the page).

export { mount } from './mount.tsx';
export { frame } from './frame.ts';
export { defineElement, UsualOfficeWorkbook } from './element.ts';
export type {
  Author,
  EmbedEditor,
  EmbedEvents,
  EmbedOptions,
  ExportFormat,
  Opened,
  Storage,
} from './options.ts';
