// `@usual-office/editor`: the editors, in React (docs/vision.md, layer 4). A host renders a
// `WorkbookEditor` for a workbook the session keeps, and gives it what it needs of the page.

export {
  WorkbookEditor,
  type EditorEventMap,
  type WorkbookEditorHandle,
  type WorkbookEditorProps,
} from './WorkbookEditor.tsx';
export type {
  Address,
  EditorChrome,
  EditorEvents,
  EditorMode,
  EditorServices,
  FontProvider,
  Going,
} from './host.tsx';
export { googleFonts } from './fonts/provider.ts';
export type { Selected, TextPlace } from './selection.ts';
export { hrefOf, parseRoute, type Route } from './route.ts';
export { EditorShellSkeleton, HomeShellSkeleton } from './ui/Skeleton.tsx';
/** The name the person gave, that their changes and comments are made under. */
export { currentAuthor } from './editor/comments/author.ts';
/** Frees the object URLs of pictures no open workbook shows (`configure({ assetsReleased })`). */
export { revokeImageUrls } from './image.ts';
