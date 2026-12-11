// What one editor knows of the page around it (docs/vision.md, layer 4): where it is in its
// workbook, how to go elsewhere, and the services the host supplies. Every editor on a page has
// its own: nothing here is shared between instances.

import { createContext, useContext, type RefObject } from 'react';

import type { Route } from './route.ts';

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

/**
 * Fonts beyond those the editor bundles and the device has. Made by a provider's function:
 * `googleFonts()` is the one there is. Its fonts go into the page's `document.fonts`, which
 * every editor on the page shares.
 */
export type FontProvider = {
  readonly provider: 'google-fonts';
  /** Starts offering the fonts; the returned function stops. */
  offer(): () => void;
};

/** What the host supplies. Each is optional: the editor goes without, or does it itself. */
export type EditorServices = {
  /** More fonts (`googleFonts()`). None: bundled and installed fonts only, and the editor
   * asks no one for others. */
  fonts?: FontProvider;
  /** What following a link to the web does. Default: a new browser tab. */
  openLink?: (href: string) => void;
  /** Prints. Default: the browser's print dialog. */
  print?: () => void;
};

/** What an editor tells its host. */
export type EditorEvents = {
  /** The editor went to another tab or place in its workbook. */
  onTabChange?: (address: Address) => void;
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
  navigate: (route: Route) => void;
  mode: EditorMode;
  chrome: Required<EditorChrome>;
  services: EditorServices;
  /** The editor's root element: keyboard shortcuts and page events act only inside it. */
  root: RefObject<HTMLElement | null>;
  /** This editor's own values (`instanceOf`): what would otherwise be a module's singleton. */
  instances: Map<object, unknown>;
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
export function useNavigate(): (route: Route) => void {
  return useEditorHost().navigate;
}

/** The host from its events: a route in `book` goes to `onTabChange`, another workbook's to
 * `onOpenWorkbook`, the workspace to `onClose`. */
export function navigatorFor(book: string, events: EditorEvents): (route: Route) => void {
  return (route) => {
    if (route.page === 'workspace') events.onClose?.();
    else if (route.book === book) {
      const { page: _page, ...address } = route;
      events.onTabChange?.(address);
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
export function instanceOf<T>(host: EditorHost, key: object, make: () => T): T {
  if (!host.instances.has(key)) host.instances.set(key, make());
  return host.instances.get(key) as T;
}

/** This editor's own value for `key` (`instanceOf`), from a component. */
export function useInstance<T>(key: object, make: () => T): T {
  return instanceOf(useEditorHost(), key, make);
}
