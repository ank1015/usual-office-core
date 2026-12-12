// What one editor knows of the page around it (docs/vision.md, layer 4): where it is in its
// workbook, how to go elsewhere, and the services the host supplies. Every editor on a page has
// its own: nothing here is shared between instances.

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useSyncExternalStore,
  type RefObject,
} from 'react';

import type { Session } from '@usual-office/session';

import { memoryPreferences, type Preference, type Preferences } from './preferences.ts';

import { hrefOf, type Route } from './route.ts';
import { isEventIn, portalRoot } from './shadow.ts';

/** Where an editor is in its workbook: the tab, and a place in it. */
export type Address = Omit<Extract<Route, { page: 'doc' }>, 'page'>;

/** How an editor lets people change the workbook. */
export type EditorMode = 'edit' | 'suggest' | 'comment' | 'view';

/** Which parts of the editor's frame are shown. */
export type EditorChrome = {
  /** The title bar: the way back, the workbook's name, search. */
  header?: boolean;
  /** The ribbon: all of it, its tabs alone (collapsed), or none. */
  ribbon?: 'full' | 'collapsed' | 'none';
  /** The workbook's tab bar. */
  tabBar?: boolean;
  /** The File menu (open, save a copy, export, version history). */
  fileMenu?: boolean;
  /** The status bar (word count, zoom, saving). */
  statusBar?: boolean;
};

/** How a font list groups families. */
export type FontCategory = 'Serif' | 'Sans Serif' | 'Display' | 'Handwriting' | 'Monospace';

/** A family a font provider offers. */
export type ProvidedFont = {
  family: string;
  category: FontCategory;
  /** Its weights, for the stylesheet a provider asks for. */
  weights?: readonly number[];
  italic?: boolean;
  /** Whether it covers Latin text. */
  latin?: boolean;
};

/** One file of a family: its bytes, and the face they are (`FontFace`'s descriptors). */
export type ProvidedFace = { bytes: ArrayBuffer; descriptors: FontFaceDescriptors };

/**
 * Fonts beyond those the editor bundles and the device has: `googleFonts()`, `fontFiles(…)` for
 * fonts the host serves itself, or a host's own. A family a document uses is loaded from its
 * provider into the page's `document.fonts`, which every editor on the page shares.
 */
export type FontProvider = {
  /** What the font list calls its families: "Google Fonts". */
  readonly name: string;
  /** Whether its files come from another site, which the person may turn off (File › Options). */
  readonly downloads: boolean;
  /** Every family it offers. */
  catalogue(): Promise<readonly ProvidedFont[]>;
  /** A family's faces, read (and downloaded) now. */
  faces(font: ProvidedFont, signal: AbortSignal): Promise<ProvidedFace[]>;
  /** A family's faces it holds already, read without downloading; none by default. */
  held?(font: ProvidedFont): Promise<ProvidedFace[]>;
};

/** What the host supplies. Each is optional: the editor goes without, or does it itself. */
export type EditorServices = {
  /** More fonts (`googleFonts()`, `fontFiles(…)`). None: bundled and installed fonts only, and
   * the editor asks no one for others. */
  fonts?: FontProvider;
  /** What following a link to the web does. Default: a new browser tab. */
  openLink?: (href: string) => void;
  /** Prints. Default: the browser's print dialog. */
  print?: () => void;
  /** The URL of a place in a workbook, for Copy link and links written into documents.
   * Default: the workbook's own link to it (`#/book/<id>/<tab>…`, `hrefOf`), which the editor
   * follows itself. */
  linkTo?: (address: Address) => string;
  /** Where the editor keeps the person's preferences between visits: settings, recent items,
   * zoom, what Copy holds (`localPreferences()` keeps them in the browser). None: each editor
   * keeps them in memory while it is shown. */
  preferences?: Preferences;
};

/** How the editor went somewhere: `replace` for a step no one goes back to (the slide or canvas
 * page shown, a comment opened), which a host keeps out of its history. */
export type Going = { replace?: boolean };

/** What an editor tells its host. */
export type EditorEvents = {
  /** The editor went to another tab or place in its workbook. */
  onTabChange?: (address: Address, going: Going) => void;
  /** The editor opens another workbook (a link to it, File > Open, a copy). None: the
   * workbook's links to others are not followed. */
  onOpenWorkbook?: (book: string, address?: Omit<Address, 'book'>) => void;
  /** The person leaves the workbook (it was deleted, or they chose to). */
  onClose?: () => void;
};

/** One editor's host, as the editor's parts reach it. */
export type EditorHost = {
  /** Where this editor is: its workbook's address. */
  route: Extract<Route, { page: 'doc' }>;
  /** Goes to a route: in this workbook through `onTabChange`, another through
   * `onOpenWorkbook`, the workspace through `onClose`. */
  navigate: (route: Route, going?: Going) => void;
  mode: EditorMode;
  chrome: Required<EditorChrome>;
  services: EditorServices;
  /** The editor's root element: keyboard shortcuts and page events act only inside it. */
  root: RefObject<HTMLElement | null>;
  /** This editor's own values (`instanceOf`): what would otherwise be a module's singleton. */
  instances: Map<object, unknown>;
  /** The open workbook the editor shows and edits (decision 0046). */
  session: Session;
  /** Says which kind of tab the editor shows, so its root takes that kind's accent tokens
   * (`data-editor` and `sheet-active`, ui/tokens.css). */
  showKind: (kind: EditorKind | undefined) => void;
};

/** The kinds of tab an editor shows, as its theme knows them. */
export type EditorKind = 'doc' | 'sheet' | 'canvas' | 'slides';

export const DEFAULT_CHROME: Required<EditorChrome> = {
  header: true,
  ribbon: 'full',
  tabBar: true,
  fileMenu: true,
  statusBar: true,
};

/** Follows a link to the web as the editor's host says; by default, in a new browser tab. */
export function openLink(host: EditorHost | undefined, href: string) {
  if (host?.services.openLink) host.services.openLink(href);
  else window.open(href, '_blank', 'noopener,noreferrer');
}

/** The URL of a place in a workbook, as the editor's host makes it. */
export function linkTo(host: EditorHost | undefined, address: Address): string {
  if (host?.services.linkTo) return host.services.linkTo(address);
  return hrefOf({ page: 'doc', ...address });
}

/** Prints as the editor's host says; by default, with the browser's print dialog. */
export function print(host: EditorHost | undefined) {
  if (host?.services.print) host.services.print();
  else window.print();
}

// Each shown editor's root, for code outside React that has only an element (`hostOf`).
const hosts = new WeakMap<Element, EditorHost>();

/** Registers an editor's root; the returned function unregisters it. */
export function registerHost(root: Element, host: EditorHost): () => void {
  hosts.set(root, host);
  return () => {
    if (hosts.get(root) === host) hosts.delete(root);
  };
}

/** The host of the editor an element is in, or none outside an editor (or in a frame). */
export function hostOf(element: Element | null | undefined): EditorHost | undefined {
  const root = element?.closest('.uo-editor');
  return root ? hosts.get(root) : undefined;
}

const HostContext = createContext<EditorHost | undefined>(undefined);
export const EditorHostProvider = HostContext.Provider;

/** This editor's host. Throws outside an editor. */
export function useEditorHost(): EditorHost {
  const host = useContext(HostContext);
  if (!host) throw new Error('An editor part is used outside an editor (WorkbookEditor).');
  return host;
}

/** This editor's host, or none outside an editor (a part used on its own, as a harness's). */
export function useOptionalEditorHost(): EditorHost | undefined {
  return useContext(HostContext);
}

/** Where this editor is. */
export function useRoute(): Extract<Route, { page: 'doc' }> {
  return useEditorHost().route;
}

/** Goes elsewhere from this editor. */
export function useNavigate(): (route: Route, going?: Going) => void {
  return useEditorHost().navigate;
}

/** The host from its events: a route in `book` goes to `onTabChange`, another workbook's to
 * `onOpenWorkbook`, the workspace to `onClose`. */
export function navigatorFor(
  book: string,
  events: EditorEvents,
): (route: Route, going?: Going) => void {
  return (route, going = {}) => {
    if (route.page === 'workspace') events.onClose?.();
    else if (route.book === book) {
      const { page: _page, ...address } = route;
      events.onTabChange?.(address, going);
    } else {
      const { page: _page, book: other, ...address } = route;
      events.onOpenWorkbook?.(other, address);
    }
  };
}

/**
 * This editor's own value for `key`, made the first time it is asked for. A store or a cache of
 * what one editor shows lives here, not in its module, so that two editors on a page each have
 * their own. `key` is any object the module keeps (a function, or a `Symbol`'s holder).
 */
export function instanceOf<T>(host: Pick<EditorHost, 'instances'>, key: object, make: () => T): T {
  if (!host.instances.has(key)) host.instances.set(key, make());
  return host.instances.get(key) as T;
}

/** This editor's own value for `key` (`instanceOf`), from a component. */
export function useInstance<T>(key: object, make: () => T): T {
  return instanceOf(useEditorHost(), key, make);
}

/** What makes one editor itself: its root element and its own values (`instanceOf`). Stable for
 * as long as the editor is shown, where its host changes with its route. */
export type EditorInstance = Pick<EditorHost, 'root' | 'instances'> & {
  /** The editor's open workbook; none for parts used outside any editor. */
  session?: Session;
};

/**
 * The instance of parts used outside any editor (a harness's dialog host or toasts): they share
 * it. Per page by nature: such parts have no editor to belong to.
 */
export const OUTSIDE: EditorInstance = { root: { current: null }, instances: new Map() };

/** This editor's instance, or `OUTSIDE` for a part used on its own. The same object for as long
 * as the editor is shown, where its host is a new one when its route changes. */
export function useEditorInstance(): EditorInstance {
  const host = useContext(HostContext);
  const { root, instances } = host ?? OUTSIDE;
  const session = host?.session;
  return useMemo(
    () => ({ root, instances, ...(session && { session }) }),
    [root, instances, session],
  );
}

// An editor's preferences, among its own values: the host's (`services.preferences`, which
// `WorkbookEditor` puts here), else its own in memory.
const PREFERENCES = {};

/** Keeps the host's preferences as an editor's (`WorkbookEditor`). */
export function givePreferences(instances: Map<object, unknown>, given: Preferences | undefined) {
  if (given && instances.get(PREFERENCES) !== given) instances.set(PREFERENCES, given);
}

/** The preferences of an editor, from its instance (code outside React): by default, the one
 * the person works in. Parts used outside any editor share `OUTSIDE`'s. */
export function preferencesOf(
  editor: Pick<EditorHost, 'instances'> = currentEditor(),
): Preferences {
  return instanceOf(editor, PREFERENCES, memoryPreferences);
}

/** This editor's preferences (`services.preferences`). */
export function usePreferences(): Preferences {
  return preferencesOf(useEditorInstance());
}

/** One of this editor's preferences, drawn again when it is set. */
export function usePreference<T>(preference: Preference<T>): T {
  const preferences = usePreferences();
  const subscribe = useCallback(
    (listener: () => void) => preference.subscribe(preferences, listener),
    [preference, preferences],
  );
  return useSyncExternalStore(subscribe, () => preference.get(preferences));
}

/** This editor's open workbook. Throws outside an editor. */
export function useSession(): Session {
  return useEditorHost().session;
}

/** An editor's open workbook, from its instance (code outside React). Throws for `OUTSIDE`. */
export function sessionOf(editor: EditorInstance | undefined = currentEditor()): Session {
  const session = editor.session;
  if (!session) throw new Error('This part is used outside an editor: it has no workbook.');
  return session;
}

/** This editor's own value for `key` (`instanceOf`), or the one `OUTSIDE` shares. */
export function useOwnInstance<T>(key: object, make: () => T): T {
  return instanceOf(useEditorInstance(), key, make);
}

/**
 * Where this editor's floating parts are drawn (`portalRoot`): its shadow root when it is in one,
 * so its stylesheet applies to them, or else the page's body. Before the editor's root is drawn
 * (a part drawn with it, the first time) it is the body; the part's next drawing moves it.
 */
export function usePortalRoot(): Element | DocumentFragment {
  return portalRoot(useEditorInstance().root.current);
}

// The editors on the page, the one last used last. Per page by nature: a person works in one
// editor at a time, and this says which. Only callers that have no editor of their own read it
// (`currentEditor`).
const shown: EditorInstance[] = [];

/** Notes that `editor` is shown; it is the current one until another is used. Returns the undo. */
export function showEditor(editor: EditorInstance): () => void {
  workIn(editor);
  return () => {
    const at = shown.indexOf(editor);
    if (at !== -1) shown.splice(at, 1);
  };
}

/** Notes that the person works in `editor` (a press, a key or the focus in it). */
export function workIn(editor: EditorInstance): void {
  if (shown.at(-1) === editor) return;
  const at = shown.indexOf(editor);
  if (at !== -1) shown.splice(at, 1);
  shown.push(editor);
}

/** The editors shown on the page, the one last used last. */
export function shownEditors(): readonly EditorInstance[] {
  return shown;
}

/**
 * The editor the person works in: the last one pressed, typed or focused in, or else the last
 * shown; `OUTSIDE` when none is. For a module's function called with no editor of its own, as
 * from an event handler in a part that has not been given one: a part that has its editor
 * (`useEditorInstance`) passes it instead.
 */
export function currentEditor(): EditorInstance {
  return shown.at(-1) ?? OUTSIDE;
}

/**
 * Whether a page's event is for `editor`: its target is inside the editor, or it has none of its
 * own (nothing is focused: the page's body) and this is the editor the person works in. A key
 * pressed in another editor, or in the host's page around them, is not. A part outside any
 * editor (`OUTSIDE`) has the whole page.
 */
export function isEventFor(editor: EditorInstance, event: Event): boolean {
  const root = editor.root.current;
  if (!root) return editor.instances === OUTSIDE.instances;
  if (isEventIn(root, event)) return true;
  const target = event.target;
  const page = root.ownerDocument;
  const unfocused =
    target === page.body ||
    target === page.documentElement ||
    target === page ||
    target === page.defaultView;
  return unfocused && currentEditor().instances === editor.instances;
}
