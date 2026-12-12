// A workbook's editor as a component (docs/vision.md, layer 4): its tabs, ribbon and panels for
// one open workbook, the host's `Session` (decision 0046). Everything it needs of the page comes
// in its props; two on one page share nothing.

import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type Ref,
} from 'react';

import type { Session } from '@usual-office/session';
import { showAssets } from './image.ts';

import {
  givePreferences,
  preferencesOf,
  DEFAULT_CHROME,
  EditorHostProvider,
  navigatorFor,
  registerHost,
  type Address,
  type EditorChrome,
  type EditorEvents,
  type EditorHost,
  type EditorKind,
  type EditorMode,
  type EditorServices,
  type Going,
  showEditor,
  workIn,
} from './host.tsx';
import type { Route } from './route.ts';
import { changesOf } from './extensions/changes.ts';
import type { Commands, Extension, WorkbookChange } from './extensions/extension.ts';
import { extensionsOf, installed } from './extensions/registry.ts';
import { type KeyBinding, keymapOf } from './keymap/keymap.ts';
import { selectionOf, type Selected } from './selection.ts';
import { EditorShellSkeleton } from './ui/Skeleton.tsx';
import { HandleContext } from './useEditor.ts';
import { offerFonts } from './fonts/provided.ts';

// The editors load when an editor is first shown, not with the module that names them.
const FilePage = lazy(() => import('./file/FilePage.tsx').then((m) => ({ default: m.FilePage })));

export type WorkbookEditorProps = EditorEvents & {
  /** The open workbook (`openWorkbook({ backend, id, author, lazy: true })`): the editor shows
   * and edits it, opens the engines of the tabs it shows, and does not close it. Its presence
   * channel, if any, is how people in the workbook see each other. */
  session: Session;
  /** The tab shown, and a place in it; none: the workbook's last tab shown. */
  tab?: Omit<Address, 'book'> | undefined;
  /** How people may change the workbook. Default: edit. */
  mode?: EditorMode;
  chrome?: EditorChrome;
  services?: EditorServices;
  /** What the host adds (`defineExtension`); one with a built-in's name replaces it. Keep the
   * array the same between renders while it does not change. */
  extensions?: readonly Extension[];
  /** The look: values for the `--uo-*` tokens (`{ accent: '#5b2a86' }` sets `--uo-accent`),
   * over the editor's own. */
  theme?: Theme;
  /**
   * Keys for commands, over the editor's own and the extensions': `{ keys: 'Mod+Shift+B',
   * command: 'home.bold' }` gives Bold those keys in place of its own, `{ keys: [], command }`
   * takes a command's keys away, and `{ keys: 'Mod+K', command: null }` frees keys. `kinds`
   * limits one to some kinds of tab. `commands.list()` gives each command's keys now.
   */
  keymap?: readonly KeyBinding[];
  className?: string;
  ref?: Ref<WorkbookEditorHandle>;
};

/** Values for the editor's design tokens, by name without `--uo-` (contracts/editor.md). */
export type Theme = Partial<Record<ThemeToken, string>>;

/** The tokens a theme may set. */
export type ThemeToken =
  | 'surface'
  | 'surface-subtle'
  | 'surface-hover'
  | 'surface-pressed'
  | 'surface-selected'
  | 'text'
  | 'text-secondary'
  | 'text-muted'
  | 'text-disabled'
  | 'border'
  | 'border-subtle'
  | 'danger'
  | 'danger-bg'
  | 'accent'
  | 'accent-hover'
  | 'accent-pressed'
  | 'accent-text'
  | 'accent-soft'
  | 'accent-line'
  | 'radius-sm'
  | 'radius-md'
  | 'radius-lg'
  | `presence-${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8}`
  | 'view-ground'
  | 'view-gap'
  | 'view-page-shadow';

/** What a host may follow in an editor. */
export type EditorEventMap = {
  /** What is selected changed (`selection()`). */
  selection: Selected | undefined;
  /** The workbook changed: here, or another copy's change applied here. */
  change: WorkbookChange;
};

/** What a host may do with an editor it holds a ref to. */
export type WorkbookEditorHandle = {
  /** Moves the keyboard into the editor's content. */
  focus(): void;
  /** Every command: the ribbon's of the tab shown (`home.bold`), its kind's shortcuts and the
   * extensions', each with its keys. */
  commands: Commands;
  /** Where the editor is in its workbook. */
  address(): Address;
  /** What is selected, typed per kind of tab; none before a tab shows a selection. */
  selection(): Selected | undefined;
  /** Follows an event; answers how to stop. */
  on<E extends keyof EditorEventMap>(
    event: E,
    listener: (value: EditorEventMap[E]) => void,
  ): () => void;
  /**
   * The workbook as a file, as last saved (an edit is saved once it is drawn): a `.uoffice` of
   * every tab, the shown document as `.docx`, the workbook's sheets as `.xlsx`, or the shown
   * presentation as `.pptx`.
   */
  export(format: 'uoffice' | 'docx' | 'xlsx' | 'pptx'): Promise<Blob>;
};

const TYPES = {
  uoffice: 'application/json',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
} as const;

async function exportWorkbook(
  session: Session,
  tab: string | undefined,
  format: keyof typeof TYPES,
): Promise<Blob> {
  const [{ workbookFile, withEngine }, io] = await Promise.all([
    import('./workbook/create.ts'),
    import('@usual-office/core/io'),
  ]);
  await io.load({ engines: ['book'] });
  if (format === 'pptx') {
    const shown = session.workbook.book.value.tabs.find((t) => t.id === tab);
    if (shown?.kind !== 'slides') throw new Error('The tab shown is not a presentation.');
    await io.load({ engines: ['io'] });
    const bytes = await withEngine(session, shown.id, (deck) =>
      (deck as { toPptx(): Uint8Array<ArrayBuffer> }).toPptx(),
    );
    if (!bytes) throw new Error('The presentation could not be opened.');
    return new Blob([bytes], { type: TYPES.pptx });
  }
  const file = await workbookFile(session);
  const assets = Object.entries(file.assets ?? {}).map(
    ([id, base64]) => [id, Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))] as const,
  );
  if (format === 'uoffice') return new Blob([io.writeWorkbookFile(file)], { type: TYPES.uoffice });
  await io.load({ engines: ['io'] });
  if (format === 'xlsx') {
    if (file.sheets === null) throw new Error('This workbook has no sheets.');
    return new Blob([io.workbookToXlsx(file.sheets, assets).bytes], { type: TYPES.xlsx });
  }
  const shown = file.tabs.find((t) => t.id === tab && t.kind === 'document');
  if (!shown?.content) throw new Error('The tab shown is not a document.');
  return new Blob([io.docToDocx(shown.content, assets, shown.name)], { type: TYPES.docx });
}

/** One workbook's editor. Key it by the session to start afresh for another workbook. */
export function WorkbookEditor({
  session,
  tab,
  mode = 'edit',
  chrome,
  services,
  className,
  extensions,
  theme,
  keymap,
  ref,
  onTabChange,
  onOpenWorkbook,
  onClose,
}: WorkbookEditorProps) {
  const book = session.id;
  const root = useRef<HTMLDivElement>(null);
  // This editor's own values (host.tsx `instanceOf`), kept as long as it is shown.
  const [instances] = useState(() => new Map<object, unknown>());
  // The host's store of the person's preferences, which every part reads from the instance.
  givePreferences(instances, services?.preferences);
  // The kind of tab shown, for the root's accent tokens.
  const [kind, showKind] = useState<EditorKind>();
  // Which editor a part with no editor of its own acts in (host.tsx `currentEditor`): this one
  // once shown, and again whenever it is pressed, typed or focused in, a dialog of it too.
  const [instance] = useState(() => ({ root, instances, session }));
  useLayoutEffect(() => showEditor(instance), [instance]);
  const used = useCallback(() => workIn(instance), [instance]);
  // The host's latest handlers, called when the editor goes elsewhere.
  const events = useRef<EditorEvents>({});
  useLayoutEffect(() => {
    events.current = {
      ...(onTabChange && { onTabChange }),
      ...(onOpenWorkbook && { onOpenWorkbook }),
      ...(onClose && { onClose }),
    };
  });
  // Where the editor is: where the host last put it (`tab`), then wherever the person goes, which
  // the host is told (`onTabChange`) and may follow or not.
  const tabKey = JSON.stringify(tab ?? {});
  const [place, setPlace] = useState(() => ({ given: tabKey, address: parseAddress(tabKey) }));
  if (place.given !== tabKey) setPlace({ given: tabKey, address: parseAddress(tabKey) });
  const address = place.given === tabKey ? place.address : parseAddress(tabKey);
  const navigate = useCallback(
    (route: Route, going?: Going) => {
      if (route.page === 'doc' && route.book === book) {
        const { page: _page, book: _book, ...moved } = route;
        setPlace((now) => ({ given: now.given, address: moved }));
      }
      navigatorFor(book, events.current)(route, going);
    },
    [book],
  );
  // The host's latest services, behind functions that stay the same while it offers each.
  const latest = useRef<EditorServices>({});
  useLayoutEffect(() => {
    latest.current = services ?? {};
  });
  const fonts = services?.fonts;
  const openLink = services?.openLink !== undefined;
  const print = services?.print !== undefined;
  const linkTo = services?.linkTo !== undefined;
  const shownServices = useMemo<EditorServices>(
    () => ({
      ...(fonts && { fonts }),
      ...(openLink && { openLink: (href: string) => latest.current.openLink?.(href) }),
      ...(print && { print: () => latest.current.print?.() }),
      ...(linkTo && { linkTo: (to: Address) => latest.current.linkTo?.(to) ?? '' }),
    }),
    [fonts, openLink, print, linkTo],
  );
  // Fonts load into the page's `document.fonts`: offered while an editor offering them is shown.
  useEffect(
    () => (fonts ? offerFonts(fonts, preferencesOf({ instances })) : undefined),
    [fonts, instances],
  );
  // By value: a host may give a new object each render.
  const chromeKey = JSON.stringify(chrome ?? {});
  const shownChrome = useMemo(
    () => ({ ...DEFAULT_CHROME, ...(JSON.parse(chromeKey) as EditorChrome) }),
    [chromeKey],
  );
  const host = useMemo<EditorHost>(
    () => ({
      route: { page: 'doc', book, ...address },
      navigate,
      mode,
      chrome: shownChrome,
      services: shownServices,
      root,
      instances,
      session,
      showKind,
    }),
    [book, address, navigate, mode, shownChrome, shownServices, instances, session],
  );
  // The extensions, as the host gives them, with the built-ins it does not replace.
  const extensionList = useStable(extensions);
  const shownExtensions = useMemo(() => installed(extensionList), [extensionList]);
  extensionsOf(instance).prime(shownExtensions);
  useLayoutEffect(() => {
    extensionsOf(instance).update(shownExtensions, host, kind);
  }, [instance, shownExtensions, host, kind]);
  // The keys: the host's (by value: a host may give a new array each render) over the
  // extensions' and each kind's own. Pressed anywhere in the editor, before its parts.
  const keymapKey = JSON.stringify(keymap ?? []);
  const hostKeys = useMemo(() => JSON.parse(keymapKey) as KeyBinding[], [keymapKey]);
  const extensionKeys = useMemo(
    () => shownExtensions.flatMap((extension) => extension.keys ?? []),
    [shownExtensions],
  );
  const keys = keymapOf(instance);
  keys.runCommand = (id) => extensionsOf(instance).commands.run(id);
  useLayoutEffect(() => {
    keys.update(hostKeys, extensionKeys, kind);
  }, [keys, hostKeys, extensionKeys, kind]);
  useEffect(() => {
    const element = root.current;
    if (!element) return;
    element.addEventListener('keydown', keys.keyDown, true);
    return () => element.removeEventListener('keydown', keys.keyDown, true);
  }, [keys]);
  // Each extension is told of the selection and the workbook's changes.
  useEffect(() => {
    const registry = extensionsOf(instance);
    const stopSelection = selectionOf(instance).subscribe((selected) => {
      for (const extension of shownExtensions)
        extension.on?.selection?.(selected, registry.context());
    });
    const stopChanges = changesOf(instance).subscribe((change) => {
      for (const extension of shownExtensions) extension.on?.change?.(change, registry.context());
    });
    return () => {
      stopSelection();
      stopChanges();
    };
  }, [instance, shownExtensions]);
  // Its pictures drawn from its session's bytes while it is shown.
  useEffect(() => showAssets(session.assets), [session]);
  // Presence: loaded with the first editor whose session shares it, followed while it is shown.
  useEffect(() => {
    if (!session.sharesPresence) return;
    let live = true;
    let stop: (() => void) | undefined;
    void import('./presence/connect.ts').then(({ connectPresence }) => {
      if (live) stop = connectPresence(session, instance);
    });
    return () => {
      live = false;
      stop?.();
    };
  }, [session, instance]);
  // For code outside React that holds one of the editor's elements (`hostOf`).
  useLayoutEffect(() => {
    const element = root.current;
    return element ? registerHost(element, host) : undefined;
  }, [host]);
  const handle = useMemo<WorkbookEditorHandle>(
    () => ({
      focus() {
        const target = root.current?.querySelector<HTMLElement>(
          '[contenteditable="true"], [role="grid"], [data-editor-focus]',
        );
        (target ?? root.current)?.focus({ preventScroll: true });
      },
      address: () => ({ book, ...address }),
      commands: extensionsOf(instance).commands,
      selection: () => selectionOf(instance).get(),
      on: (event, listener) =>
        event === 'selection'
          ? selectionOf(instance).subscribe(listener as (value: Selected | undefined) => void)
          : changesOf(instance).subscribe(listener as (value: WorkbookChange) => void),
      export: (format) => exportWorkbook(session, address.id, format),
    }),
    [book, address, instance, session],
  );
  useImperativeHandle(ref, () => handle, [handle]);
  // By value: a host may give a new object each render.
  const themeKey = JSON.stringify(theme ?? {});
  const themed = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(JSON.parse(themeKey) as Theme).flatMap(([token, value]) => [
          [`--uo-${token}`, value],
          // Each kind of tab has its own accent (tokens.css), which a theme's overrides.
          ...(token.startsWith('accent') ? [[`--uo-theme-${token}`, value]] : []),
        ]),
      ) as CSSProperties,
    [themeKey],
  );
  return (
    <EditorHostProvider value={host}>
      <HandleContext value={handle}>
        <div
          ref={root}
          style={themed}
          className={['uo-editor', kind === 'sheet' && 'sheet-active', className]
            .filter(Boolean)
            .join(' ')}
          data-mode={mode}
          data-editor={kind}
          // What of the chrome is hidden (styles.css): every kind of tab draws the same parts.
          data-header={shownChrome.header ? undefined : 'none'}
          data-ribbon={shownChrome.ribbon === 'full' ? undefined : shownChrome.ribbon}
          data-tab-bar={shownChrome.tabBar ? undefined : 'none'}
          data-file-menu={shownChrome.fileMenu ? undefined : 'none'}
          data-status-bar={shownChrome.statusBar ? undefined : 'none'}
          onPointerDownCapture={used}
          onKeyDownCapture={used}
          onFocusCapture={used}
        >
          <Suspense fallback={<EditorShellSkeleton />}>
            <FilePage id={address.id} />
          </Suspense>
        </div>
      </HandleContext>
    </EditorHostProvider>
  );
}

/** The same array while its items are: a host may give a new array each render. */
function useStable<T>(items: readonly T[] | undefined): readonly T[] {
  const next = items ?? NONE;
  const [kept, setKept] = useState<readonly T[]>(next);
  const same = next.length === kept.length && next.every((item, at) => item === kept[at]);
  if (!same) setKept(next);
  return same ? kept : next;
}

const NONE: readonly never[] = [];

function parseAddress(key: string): Omit<Address, 'book'> {
  return JSON.parse(key) as Omit<Address, 'book'>;
}
