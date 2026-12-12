// `@usual-office/editor`: the editors, in React (docs/vision.md, layer 4). A host renders a
// `WorkbookEditor` for a workbook the session keeps, and gives it what it needs of the page.

export {
  WorkbookEditor,
  type EditorEventMap,
  type Theme,
  type ThemeToken,
  type WorkbookEditorHandle,
  type WorkbookEditorProps,
} from './WorkbookEditor.tsx';
export { useEditor } from './useEditor.ts';
export type {
  Address,
  EditorChrome,
  EditorEvents,
  EditorMode,
  EditorServices,
  FontCategory,
  FontProvider,
  ProvidedFace,
  ProvidedFont,
  Going,
} from './host.tsx';
export { fontFiles, googleFonts, type FontFiles } from './fonts/provider.ts';
export { memoryPreferences, type Preferences } from './preferences.ts';
export { localPreferences, type LocalPreferencesOptions } from './services/localPreferences.ts';
export { importFile, type Imported } from './file/importFile.ts';
export type { Selected, TextPlace } from './selection.ts';
export {
  defineExtension,
  type CommandInfo,
  type Commands,
  type ContextMenuContribution,
  type Extension,
  type ExtensionCommand,
  type ExtensionContext,
  type MenuPlace,
  type PanelContribution,
  type RibbonContribution,
  type RibbonItem,
  type WorkbookChange,
} from './extensions/extension.ts';
export type { KeyBinding } from './keymap/keymap.ts';
/** The built-in features as extensions, by name: give one of the same name to replace it. */
export * as builtIns from './extensions/builtIns.ts';
export { hrefOf, parseRoute, type Route } from './route.ts';
export { EditorShellSkeleton, HomeShellSkeleton } from './ui/Skeleton.tsx';
/** The name the person gave, that their changes and comments are made under. */
/** Frees the object URLs of pictures; those of a workbook still shown are made again when drawn. */
export { revokeImageUrls } from './image.ts';
