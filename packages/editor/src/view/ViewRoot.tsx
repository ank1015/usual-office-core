// What every read-only viewer (`DocumentView`, `SheetView`, `CanvasView`, `SlidesView`) is
// drawn in: a root of its own (`.uo-view`) and a host of its own, so that two viewers, or a
// viewer and an editor, on one page share nothing. A viewer only reads: its host's mode is
// `view`, it goes nowhere, and it opens nothing for editing.

import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import type { Session } from '@usual-office/session';

import { EditorHostProvider, type EditorHost, type EditorKind } from '../host.tsx';
import './view.css';

/** What every viewer takes. */
export type ViewProps = {
  /** The open workbook (`openWorkbook({ backend, id, author, lazy: true })`): the viewer reads
   * the tab from it, again as it changes, and does not close it. */
  session: Session;
  /** The tab's ID. */
  tab: string;
  /** How large the pages are drawn, 1 their own size. None: fitted to `width`, or to the width
   * the viewer is given, never larger than their own size. */
  scale?: number | undefined;
  /** The width in CSS pixels each page is fitted to, when no `scale` is given. */
  width?: number | undefined;
  /** The viewer's name for assistive technology. Default: the kind's (`Document view`…). */
  label?: string | undefined;
  className?: string | undefined;
};

const NO_CHROME = {
  header: false,
  ribbon: 'none',
  tabBar: false,
  fileMenu: false,
  statusBar: false,
} as const;

const LABELS: Record<EditorKind, string> = {
  doc: 'Document view',
  sheet: 'Sheet view',
  canvas: 'Canvas view',
  slides: 'Slides view',
};

/** The width the viewer's root has for its pages, for fitting them. */
const RoomContext = createContext(0);

/** A viewer's root and host. */
export function ViewRoot({
  kind,
  session,
  tab,
  label,
  className,
  children,
}: Pick<ViewProps, 'session' | 'tab' | 'label' | 'className'> & {
  kind: EditorKind;
  children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [instances] = useState(() => new Map<object, unknown>());
  const [room, setRoom] = useState(0);
  const host = useMemo<EditorHost>(
    () => ({
      route: { page: 'doc', book: session.id, id: tab },
      // A viewer goes nowhere: what it shows is the host's to choose.
      navigate: () => {},
      mode: 'view',
      chrome: NO_CHROME,
      services: {},
      root,
      instances,
      session,
      showKind: () => {},
    }),
    [session, tab, instances],
  );
  useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    setRoom(element.clientWidth);
    const watch = new ResizeObserver(() => setRoom(element.clientWidth));
    watch.observe(element);
    return () => watch.disconnect();
  }, []);
  return (
    <EditorHostProvider value={host}>
      <RoomContext value={room}>
        <div
          ref={root}
          className={['uo-view', className].filter(Boolean).join(' ')}
          data-view={kind}
          role="document"
          aria-label={label ?? LABELS[kind]}
          aria-readonly="true"
        >
          {children}
        </div>
      </RoomContext>
    </EditorHostProvider>
  );
}

/** How much a page `pageWidth` wide is scaled: `scale`, else fitted to `width` or the room the
 * viewer has, at most its own size. */
export function useZoom(pageWidth: number, { scale, width }: Pick<ViewProps, 'scale' | 'width'>) {
  const room = useContext(RoomContext);
  if (scale !== undefined) return scale;
  const fit = width ?? room;
  if (!fit || !pageWidth) return 1;
  return Math.min(1, fit / pageWidth);
}

/**
 * What a viewer shows of the workbook: `read` reads it, again when the workbook changes, here or
 * in another copy. `free` lets go of what a value holds (object URLs) once another replaces it.
 * `key` names what is read: a new one reads afresh.
 */
export function useStored<T>(
  session: Session,
  key: string,
  read: () => Promise<T | undefined>,
  free?: (value: T) => void,
): { value: T | undefined; done: boolean; error: string | undefined } {
  const [state, setState] = useState<{
    key: string;
    value: T | undefined;
    error: string | undefined;
  }>();
  const latest = useRef({ read, free });
  useLayoutEffect(() => {
    latest.current = { read, free };
  });
  const reads = `${session.id}\n${key}`;
  useEffect(() => {
    let live = true;
    let shown: T | undefined;
    let reading = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      const at = ++reading;
      try {
        const value = await latest.current.read();
        if (!live || at !== reading) {
          if (value !== undefined) latest.current.free?.(value);
          return;
        }
        const old = shown;
        shown = value;
        setState({ key: reads, value, error: undefined });
        // After the frame that draws the new value: the old one is no longer shown.
        if (old !== undefined) setTimeout(() => latest.current.free?.(old), 1000);
      } catch (error) {
        if (live && at === reading)
          setState({
            key: reads,
            value: shown,
            error: error instanceof Error ? error.message : String(error),
          });
      }
    };
    const again = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void load(), 150);
    };
    void load();
    const stop = session.on('change', again);
    return () => {
      live = false;
      clearTimeout(timer);
      stop();
      if (shown !== undefined) latest.current.free?.(shown);
    };
  }, [session, reads]);
  const mine = state?.key === reads ? state : undefined;
  return { value: mine?.value, done: mine !== undefined, error: mine?.error };
}

/** What a viewer shows while it reads, when there is nothing to show, or when it failed. */
export function ViewStatus({
  done,
  error,
  empty,
}: {
  done: boolean;
  error?: string | undefined;
  empty?: string;
}) {
  if (error)
    return (
      <p className="uo-view-status" role="alert">
        {error}
      </p>
    );
  if (!done)
    return (
      <p className="uo-view-status" role="status" aria-busy="true">
        Loading…
      </p>
    );
  return empty ? (
    <p className="uo-view-status" role="status">
      {empty}
    </p>
  ) : null;
}
