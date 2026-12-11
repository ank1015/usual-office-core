// What one sheet editor keeps of its own outside React (docs/vision.md, layer 4): its open
// panel, dialog and pane, its selected chart and objects, its requests. Two editors on a page each
// have their own. A store here is one editor's: the module names it, and the editor's host
// (`instances`, host.tsx) holds it. Event handlers and commands reach it through the sheet
// `Editor` (`editor.scope`), components through `useSheetScope()`.

import { type RefObject, useSyncExternalStore } from 'react';

import {
  type EditorHost,
  type EditorInstance,
  isEventFor,
  OUTSIDE,
  useOptionalEditorHost,
} from '../host.tsx';

/** One editor's own values: its host's `instances`. */
export type SheetScope = Map<object, unknown>;

/** Whatever leads to an editor's scope: the scope, the sheet `Editor`, or the editor's host. */
export type InScope = SheetScope | { readonly scope: SheetScope } | Pick<EditorHost, 'instances'>;

/** The scope of sheet parts drawn outside an editor (a harness's): the page's (`OUTSIDE`). */
const outside: SheetScope = OUTSIDE.instances;

export function scopeOf(at: InScope): SheetScope {
  if (at instanceof Map) return at;
  // Read, not tested with `in`: the ribbon's stand-in editor is a proxy that only reads.
  const { scope } = at as { scope?: SheetScope };
  return scope ?? (at as Pick<EditorHost, 'instances'>).instances;
}

/** Where the editor's root element, and its host as last drawn, are kept in its scope. */
const ROOT = {};
const HOST = {};

/** The scope of the editor this component is drawn in. */
export function useSheetScope(): SheetScope {
  const host = useOptionalEditorHost();
  if (!host) return outside;
  if (!host.instances.has(ROOT)) host.instances.set(ROOT, host.root);
  host.instances.set(HOST, host);
  return host.instances;
}

/**
 * The editor's root element, where a lookup by selector finds its own elements and not
 * another editor's; the document outside an editor.
 */
export function surfaceOf(at: InScope): HTMLElement | Document {
  return rootOf(at) ?? document;
}

function rootOf(at: InScope): HTMLElement | null | undefined {
  return (scopeOf(at).get(ROOT) as RefObject<HTMLElement | null> | undefined)?.current;
}

/**
 * The editor `at` is in, as the shared editor services take it (`showToast`, `openDialog`,
 * `setFocusView`, `setRibbonTab`, …): its root and its own values.
 */
export function instanceIn(at: InScope): EditorInstance {
  const root = scopeOf(at).get(ROOT) as RefObject<HTMLElement | null> | undefined;
  return { root: root ?? { current: null }, instances: scopeOf(at) };
}

/**
 * The editor's host (its route, how to go elsewhere, its services), for commands outside React;
 * none outside an editor.
 */
export function hostIn(at: InScope): EditorHost | undefined {
  return scopeOf(at).get(HOST) as EditorHost | undefined;
}

/**
 * Whether a page event is the editor's: its target is in the editor's root (`isEventFor`). A
 * key pressed in another editor is that editor's. Outside an editor, every event is.
 */
export function inEditor(at: InScope, event: Event): boolean {
  return isEventFor(instanceIn(at), event);
}

/** Each editor's own value, made the first time the editor asks for it. */
export function perEditor<T>(make: () => T): (at: InScope) => T {
  const key = {};
  return (at) => {
    const scope = scopeOf(at);
    if (!scope.has(key)) scope.set(key, make());
    return scope.get(key) as T;
  };
}

/** A value kept outside React, which components follow (`useStore`). */
export class Store<S> {
  #state: S;
  readonly #listeners = new Set<() => void>();

  constructor(initial: S) {
    this.#state = initial;
  }

  get = (): S => this.#state;

  set = (next: S): void => {
    if (Object.is(next, this.#state)) return;
    this.#state = next;
    for (const listener of this.#listeners) listener();
  };

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
}

/** Each editor's own `Store`, starting at `initial()`. */
export function perEditorStore<S>(initial: () => S): (at: InScope) => Store<S> {
  return perEditor(() => new Store(initial()));
}

/** Follows a store: drawn again when it changes. */
export function useStore<S>(store: Store<S>): S {
  return useSyncExternalStore(store.subscribe, store.get);
}
