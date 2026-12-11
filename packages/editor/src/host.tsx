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
  /** The ribbon: all of it, its tabs alone (collapsed), or none. */
  ribbon?: 'full' | 'collapsed' | 'none';
  /** The workbook's tab bar. */
  tabBar?: boolean;
  /** The File menu (open, save a copy, export, version history). */
  fileMenu?: boolean;
  /** The status bar (word count, zoom, saving). */
  statusBar?: boolean;
};

/** A font family the host offers, with the weights and whether it has italics. */
export type OfferedFont = {
  family: string;
  category: string;
  weights: readonly number[];
  italic: boolean;
};

/** Fonts beyond those the editor bundles and the device has. */
export interface FontProvider {
  /** The families offered, by lowercase family name. */
  catalogue(): Promise<ReadonlyMap<string, OfferedFont>>;
  /** The CSS that loads a family's faces (`@font-face` rules), or none. */
  css(family: string, weights: readonly number[], italic: boolean): Promise<string | undefined>;
}

/** What the host supplies. Each is optional: the editor goes without, or does it itself. */
export type EditorServices = {
  /** More fonts (`googleFonts()` is one provider). None: bundled and installed fonts only. */
  fonts?: FontProvider;
  /** Where a pasted or inserted image goes: answers the URL to show it at, or none to keep
   * its bytes in the workbook. */
  upload?: (bytes: Uint8Array, type: string) => Promise<string | undefined>;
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
};

export const DEFAULT_CHROME: Required<EditorChrome> = {
  ribbon: 'full',
  tabBar: true,
  fileMenu: true,
  statusBar: true,
};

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
