// What a page gives the embedded editor, and the handle it gets back: the same for `mount`, the
// `<usual-office-workbook>` element and `frame` (docs/vision.md, layer 5).

import type {
  CommandInfo,
  EditorChrome,
  EditorMode,
  Extension,
  KeyBinding,
  Selected,
  WorkbookChange,
} from '@usual-office/editor';
import type { RemoteBackend } from '@usual-office/core/backend';

/** Where the editor keeps workbooks. */
export type Storage =
  /** Only while the page is open: kept in the page's memory, written nowhere. */
  | 'memory'
  /** On the device, in the page's origin, as the app keeps them. */
  | 'indexeddb'
  /** Elsewhere, with a copy on the device: the host's backend (`RemoteBackend`). */
  | { remote: RemoteBackend };

export type Author = {
  /** The same for one person everywhere. Default: one kept on the device. */
  id?: string;
  name: string;
};

export type EmbedOptions = {
  /** The file to open: a `.docx`, `.xlsx`, `.pptx` or `.uoffice`, as bytes, a `Blob` or a URL to
   * fetch. It becomes a new workbook in `storage`. With neither `file` nor `book`, a new blank
   * document. */
  file?: Blob | ArrayBuffer | Uint8Array | string | URL;
  /** The file's name, for its kind when `file` is bytes. Default: the URL's or the `File`'s. */
  name?: string;
  /** A workbook already in `storage`, by ID, to open instead of a file. */
  book?: string;
  /** Default: `'memory'`. One page keeps one storage: the first editor's. */
  storage?: Storage;
  author?: Author;
  /** Where the embed's files (its stylesheet, wasm, workers, fonts and `frame.html`) are served.
   * Default: beside `embed.js`. Serve them from the page's own origin to run under a strict
   * Content Security Policy. */
  assetsUrl?: string | URL;
  mode?: EditorMode;
  chrome?: EditorChrome;
  /** Not across `frame`: functions do not cross to an iframe. */
  extensions?: readonly Extension[];
  /** Keys for commands over the editor's own (`WorkbookEditor`'s `keymap`):
   * `[{ keys: 'Mod+Shift+B', command: 'home.bold' }]`. Crosses to `frame`. */
  keymap?: readonly KeyBinding[];
  onChange?: (change: WorkbookChange) => void;
  onSelection?: (selected: Selected | undefined) => void;
};

/** The workbook an editor shows. */
export type Opened = { book: string; tab: string };

export type ExportFormat = 'uoffice' | 'docx' | 'xlsx';

/** An embedded editor. Every call is asynchronous, so the same code drives one in an iframe. */
export type EmbedEditor = {
  /** Settles once the workbook is open and its tab shown, so its commands run: where it is,
   * or why it could not open. */
  readonly ready: Promise<Opened>;
  /** The workbook as a file, as last saved. */
  export(format: ExportFormat): Promise<Blob>;
  /** Runs a command (`home.bold`, or an extension's); answers whether there was one to run. */
  run(command: string): Promise<boolean>;
  /** The commands there are now. */
  commands(): Promise<CommandInfo[]>;
  /** What is selected. */
  selection(): Promise<Selected | undefined>;
  /** Moves the keyboard into the editor. */
  focus(): void;
  /** Follows changes to the workbook and the selection; answers how to stop. */
  on<E extends keyof EmbedEvents>(event: E, listener: (value: EmbedEvents[E]) => void): () => void;
  /** Takes the editor out of the page. */
  destroy(): void;
};

export type EmbedEvents = {
  change: WorkbookChange;
  selection: Selected | undefined;
};
