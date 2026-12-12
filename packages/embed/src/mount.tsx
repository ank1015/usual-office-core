// `UsualOffice.mount`: one workbook's editor in an element of the page. The editor, React and the
// engines load when the first editor mounts, not with the script.

import type { Preferences, WorkbookEditorHandle } from '@usual-office/editor';

import { addFonts, assetsBase, linkStyles } from './assets.ts';
import type { EmbedEditor, EmbedEvents, EmbedOptions, Opened } from './options.ts';
import { authorOf, useStorage } from './storage.ts';

// The person's preferences (zoom, recent items, what Copy holds), shared by the page's editors:
// kept on the device with the workbooks, or in the page's memory with them.
let pagePreferences: Preferences | undefined;

function preferencesFor(
  storage: EmbedOptions['storage'],
  editor: typeof import('@usual-office/editor'),
) {
  return (pagePreferences ??=
    (storage ?? 'memory') === 'memory' ? editor.memoryPreferences() : editor.localPreferences());
}

/** The editor of `options.file` (or `book`, or a new document) in `element`, which it fills. */
export function mount(element: HTMLElement, options: EmbedOptions = {}): EmbedEditor {
  const listeners: { [E in keyof EmbedEvents]: Set<(value: EmbedEvents[E]) => void> } = {
    change: new Set(),
    selection: new Set(),
  };
  let destroyed = false;
  let unmount: (() => void) | undefined;
  // The workbook open in the editor, closed with it.
  let close: (() => void) | undefined;
  let handle: WorkbookEditorHandle | undefined;
  const { promise: handleReady, resolve: gotHandle } =
    Promise.withResolvers<WorkbookEditorHandle>();

  const ready = (async (): Promise<Opened> => {
    assetsBase(options.assetsUrl);
    const place = element.getRootNode();
    const shadow = place instanceof ShadowRoot ? place : undefined;
    await linkStyles(shadow ?? document);
    if (shadow) addFonts(shadow);
    const [{ backend, keep }, { createElement }, { createRoot }, editor, { openWorkbook }] =
      await Promise.all([
        useStorage(options.storage),
        import('react'),
        import('react-dom/client'),
        import('@usual-office/editor'),
        import('@usual-office/session'),
      ]);
    const opened: Opened =
      options.book !== undefined
        ? { book: options.book, tab: '' }
        : await editor.importFile(backend, await fileOf(options.file, options.name), {
            preferences: preferencesFor(options.storage, editor),
          });
    if (destroyed) return opened;
    const session = await openWorkbook({
      backend,
      id: opened.book,
      author: authorOf(options.author),
      lazy: true,
      batch: { wait: 150, max: 500 },
      ...(keep && { keep }),
    });
    close = () => void session.close().catch(() => undefined);
    if (destroyed) {
      close();
      return opened;
    }
    element.classList.add('uo-embed');
    const root = createRoot(element);
    root.render(
      createElement(editor.WorkbookEditor, {
        session,
        services: { preferences: preferencesFor(options.storage, editor) },
        ...(opened.tab && { tab: { id: opened.tab } }),
        ...(options.mode && { mode: options.mode }),
        ...(options.chrome && { chrome: options.chrome }),
        ...(options.extensions && { extensions: options.extensions }),
        ...(options.keymap && { keymap: options.keymap }),
        ref: (shown: WorkbookEditorHandle | null) => {
          if (!shown || handle) return;
          handle = shown;
          gotHandle(shown);
        },
      }),
    );
    unmount = () => root.unmount();
    const shown = await handleReady;
    const stops = [
      shown.on('change', (change) => {
        options.onChange?.(change);
        for (const listener of listeners.change) listener(change);
      }),
      shown.on('selection', (selected) => {
        options.onSelection?.(selected);
        for (const listener of listeners.selection) listener(selected);
      }),
    ];
    const stopRoot = unmount;
    unmount = () => {
      for (const stop of stops) stop();
      stopRoot();
    };
    await tabShown(shown, () => destroyed);
    return { book: opened.book, tab: opened.tab || shown.address().id || '' };
  })();

  const editor = () =>
    ready.then(() => {
      if (destroyed || !handle) throw new Error('The editor was taken out of the page.');
      return handle;
    });

  return {
    ready,
    export: async (format) => (await editor()).export(format),
    run: async (command) => (await editor()).commands.run(command),
    commands: async () => (await editor()).commands.list(),
    selection: async () => (await editor()).selection(),
    focus: () => handle?.focus(),
    on(event, listener) {
      const set = listeners[event] as Set<typeof listener>;
      set.add(listener);
      return () => set.delete(listener);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      unmount?.();
      close?.();
      element.classList.remove('uo-embed');
    },
  };
}

/** The longest `ready` waits for the tab's editor before it settles anyway. */
const SHOWN_WITHIN = 10_000;

/**
 * Settles once the tab's own editor is shown: the editor's commands (its ribbon's and its
 * kind's shortcuts, not only the extensions') are there, so `run` works as soon as `ready` does.
 * The tab's editor loads after `WorkbookEditor` gives its handle.
 */
function tabShown(handle: WorkbookEditorHandle, gone: () => boolean): Promise<void> {
  const started = performance.now();
  return new Promise((resolve) => {
    const look = () => {
      if (
        gone() ||
        performance.now() - started > SHOWN_WITHIN ||
        handle.commands.list().some((command) => command.extension === undefined)
      )
        resolve();
      else setTimeout(look, 16);
    };
    look();
  });
}

/** `file` as a `File` with a name the importer reads its kind from. */
async function fileOf(
  file: EmbedOptions['file'],
  name: string | undefined,
): Promise<File | undefined> {
  if (file === undefined) return undefined;
  if (typeof file === 'string' || file instanceof URL) {
    const url = new URL(file, document.baseURI);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url} answered ${response.status}`);
    const named = name ?? decodeURIComponent(url.pathname.split('/').pop() || 'Document.docx');
    return new File([await response.blob()], named);
  }
  if (file instanceof File) return name === undefined ? file : new File([file], name);
  if (file instanceof Blob) return new File([file], name ?? 'Document.docx');
  const bytes = file instanceof Uint8Array ? file : new Uint8Array(file);
  return new File([bytes as Uint8Array<ArrayBuffer>], name ?? 'Document.docx');
}
