// The canvas editor (CANVAS-STAGE-001): the menubar where the other tabs have their tab row and
// ribbon, then the left sidebar, the tool rail, the stage and the right sidebar side by side.
// Keys go to the command registry; right-clicks open the stage's menus.
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from 'react';

import { setFocusView, useFocusView } from '../../doc/focusView.ts';
import { FocusExit } from '../../editor/FocusExit.tsx';
import { isEventFor, useEditorInstance } from '../../host.tsx';
import type { MenuEntry as AppEntry } from '../../editor/ribbon/menu.tsx';
import type { TabFile } from '../../workbook/files.ts';
import {
  actions,
  canvasKeyCommands,
  offInPage,
  type ActionContext,
  type ContextItem,
} from '../actions.ts';
import { keymapOf } from '../../keymap/keymap.ts';
import { pageViewOf, usePageView } from '../page/pageView.ts';
import { useCanvasView, type CanvasSession } from '../session.ts';
import { toDesign } from '../stage/camera.ts';
import { stageOf } from '../stage/controller.ts';
import { releaseAll, setHeld, setZoomHeld } from '../stage/held.ts';
import { registerMoveToPage } from '../stage/actions.ts';
import { Stage } from '../stage/Stage.tsx';
import { useCanvasAddress } from './address.ts';
import { useContextMenu } from './ContextMenu.tsx';
import { Menubar, appEntries } from './Menubar.tsx';
import { useCanvasPrefs, useSessionView } from './prefs.ts';
import { present } from './present.ts';
import { LeftSidebar, RightSidebar } from './Sidebars.tsx';
import { Toolbar } from './Toolbar.tsx';
import './canvas.css';
import { TaskPaneHost } from '../../editor/ribbon/hosts.tsx';
import { eventElement, eventTarget, treeOf } from '../../shadow.ts';

/** What is between sections of a context menu. */
const LINE = '|';

/** The ground's menu (CANVAS-STAGE-031). */
const GROUND = ['edit.paste', 'insert.newFrame', 'edit.selectAll', 'view.zoomToFit'];
/** A frame's menu. */
const FRAME = [
  'edit.cut',
  'edit.copy',
  'edit.paste',
  'edit.pasteOver',
  'edit.pasteReplace',
  'edit.duplicate',
  LINE,
  'edit.copyPng',
  'edit.copyLink',
  'file.export',
  LINE,
  'arrange.order',
  'arrange.moveToPage',
  'frame.openAsHtml',
  LINE,
  'frame.rename',
  'arrange.hide',
  'arrange.lock',
  LINE,
  'file.versionHistory',
  LINE,
  'edit.delete',
];
/** A locked frame's menu offers only these. */
const LOCKED = new Set([
  'frame.openAsHtml',
  'edit.copy',
  'edit.copyPng',
  'edit.copyLink',
  'file.export',
  'arrange.lock',
  'file.versionHistory',
]);

/**
 * A context menu's entries from command ids; unknown ids are left out, and so is a '?id' while
 * it is off. A `{ label, ids }` item is a submenu of those commands.
 */
export function contextEntries(items: readonly ContextItem[], cx: ActionContext): AppEntry[] {
  const out: AppEntry[] = [];
  for (const item of items) {
    if (typeof item !== 'string') {
      const inner = contextEntries(item.ids, cx);
      if (inner.length === 0) continue;
      out.push({
        label: item.label,
        disabled: !inner.some(
          (e) => (e.type ?? 'item') === 'item' && !('disabled' in e && e.disabled),
        ),
        submenu: inner,
      });
      continue;
    }
    if (item === LINE) {
      if (out.length > 0 && out.at(-1)?.type !== 'divider') out.push({ type: 'divider' });
      continue;
    }
    const optional = item.startsWith('?');
    const id = optional ? item.slice(1) : item;
    const action = actions.get(id);
    if (!action || action.hidden?.(cx) || offInPage(action, cx)) continue;
    if (optional && !actions.enabled(action, cx)) continue;
    // A command with a submenu of commands (Order ›, Move to Page ›) shows it.
    const submenu = actions
      .all()
      .filter((a) => a.submenu !== undefined && a.id.startsWith(`${id}.`) && !a.hidden?.(cx));
    const parent = actions.all().some((a) => a.submenu !== undefined && a.id.startsWith(`${id}.`));
    if (parent) {
      out.push({
        label: actions.label(action, cx),
        disabled: submenu.every((a) => !actions.enabled(a, cx)),
        submenu: () =>
          appEntries(
            submenu.map((a) => ({ kind: 'item' as const, item: actions.item(a, cx) })),
            cx,
          ),
      });
      continue;
    }
    out.push(...appEntries([{ kind: 'item', item: actions.item(action, cx) }], cx));
  }
  while (out.at(-1)?.type === 'divider') out.pop();
  return out;
}

/** Where the right sidebar opens over the stage (canvas.css's breakpoint). */
const NARROW = '(width < 1100px)';

function typing(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.matches('input, textarea, select'))
  );
}

/**
 * Below 1100 px the right sidebar opens over the stage when a frame is selected or elements
 * are picked, and Escape closes it before anything else (CANVAS-STAGE-001).
 * Isolated into a leaf component gated by `matchMedia(NARROW)` so wide desktop viewports do
 * ZERO root `CanvasEditor` re-renders on selection or element pick changes.
 */
const NarrowInspectWatcher = memo(function NarrowInspectWatcher({
  session,
  rootRef,
}: {
  session: CanvasSession;
  rootRef: RefObject<HTMLDivElement | null>;
}) {
  const [narrow, setNarrow] = useState(
    () => typeof matchMedia !== 'undefined' && matchMedia(NARROW).matches,
  );
  useEffect(() => {
    if (typeof matchMedia === 'undefined') return;
    const mq = matchMedia(NARROW);
    const update = () => setNarrow(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!narrow && el) delete el.dataset['inspect'];
  }, [narrow, rootRef]);
  if (!narrow) return null;
  return <NarrowInspectActive session={session} rootRef={rootRef} />;
});

function NarrowInspectActive({
  session,
  rootRef,
}: {
  session: CanvasSession;
  rootRef: RefObject<HTMLDivElement | null>;
}) {
  const chosen = useCanvasView(session, (v) =>
    v.picked ? `${v.picked.frame}:${v.picked.elements.join(',')}` : v.selection.join(','),
  );
  const [dismissed, setDismissed] = useState<string | null>(null);
  const inspect = chosen !== '' && dismissed !== chosen;
  const instance = useEditorInstance();

  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    if (inspect) el.dataset['inspect'] = '';
    else delete el.dataset['inspect'];
    return () => {
      delete el.dataset['inspect'];
    };
  }, [inspect, rootRef]);

  useEffect(() => {
    if (!inspect) return;
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || typing(eventTarget(e)) || !isEventFor(instance, e))
        return;
      const page = rootRef.current ?? document;
      if (!matchMedia(NARROW).matches || page.querySelector('dialog[open], :popover-open')) return;
      e.preventDefault();
      e.stopPropagation();
      setDismissed(chosen);
    };
    window.addEventListener('keydown', escape, true);
    return () => window.removeEventListener('keydown', escape, true);
  }, [inspect, chosen, instance, rootRef]);

  return null;
}

export const CanvasEditor = memo(function CanvasEditor({
  session,
  file,
  pending,
  focusRef,
}: {
  session: CanvasSession;
  file: TabFile;
  pending: boolean;
  focusRef: RefObject<() => void>;
}) {
  const prefs = useCanvasPrefs();
  const { outlines } = useSessionView();
  const viewing = useCanvasView(session, (v) => v.mode === 'viewing');
  const focus = useFocusView();
  const { presenting } = usePageView(session);
  const stage = stageOf(session);
  const menu = useContextMenu();
  const root = useRef<HTMLDivElement>(null);
  const instance = useEditorInstance();
  const focusStage = useCallback(() => stage.element?.focus({ preventScroll: true }), [stage]);
  useLayoutEffect(() => {
    focusRef.current = focusStage;
  }, [focusRef, focusStage]);
  const onPresent = useCallback(() => present(session), [session]);
  useCanvasAddress(session, file.id);
  useEffect(() => registerMoveToPage(session), [session]);
  // Fitting and flying keep clear of the toolbar while it shows (CANVAS-STAGE-001).
  // An HTML tab's Full Screen keeps the toolbar: the page and the toolbar alone (HTML-VIEW-005).
  const toolbar = !focus || (session.page && !presenting);
  useEffect(() => stage.setToolbar(toolbar), [stage, toolbar]);

  // Its commands, which the editor lists and a host may give keys (keymap.ts).
  useEffect(
    () =>
      keymapOf(instance).provide('canvas', {
        commands: () => canvasKeyCommands(session),
        run: (id) => actions.run(id, { session, source: 'key' }),
      }),
    [instance, session],
  );

  // Keys (CANVAS-STAGE-033): the registry's commands; bare keys only with the keyboard in the
  // stage. Held keys (Space, Z, ⌥) change what a press does.
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      if (treeOf(root.current).querySelector('dialog:modal')) return;
      const at = eventElement(e);
      const target = at instanceof HTMLElement ? at : null;
      // A menu or dropdown has its own keys: Escape closes it rather than running a command.
      if (target?.closest(':popover-open')) return;
      const inField = typing(target);
      const inStage =
        !inField &&
        (target === null ||
          target === document.body ||
          !!target.closest('.cv-stage') ||
          target === root.current);
      // The keyboard's held keys are the page's; its commands are the editor's it is pressed in.
      setHeld(e.key, e.code, true, target);
      if (!isEventFor(instance, e)) return;
      if (inStage && e.code === 'KeyZ' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        setZoomHeld(true);
        return;
      }
      if (inStage && e.key === ' ') e.preventDefault();
      const cx: ActionContext = { session, source: 'key', event: e };
      const action = actions.match(e, { inStage, inField }, undefined, cx);
      if (!action) return;
      // Escape with nothing to cancel is left for Full Screen and the app.
      if (e.key === 'Escape' && !actions.enabled(action, cx)) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat && !/^(arrange|element)\.nudge/.test(action.id)) return;
      actions.run(action, cx);
    };
    const up = (e: KeyboardEvent) => setHeld(e.key, e.code, false, eventTarget(e));
    const blur = () => releaseAll();
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, [session, instance]);

  // An HTML tab's Present (HTML-VIEW-004) ends with Full Screen, and Escape ends it first.
  useEffect(() => {
    if (presenting && !focus) pageViewOf(session).endPresent();
  }, [presenting, focus, session]);
  useEffect(() => {
    if (!presenting) return;
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || !isEventFor(instance, e)) return;
      e.preventDefault();
      e.stopPropagation();
      pageViewOf(session).endPresent();
      focusStage();
    };
    window.addEventListener('keydown', escape, true);
    return () => window.removeEventListener('keydown', escape, true);
  }, [presenting, session, focusStage, instance]);

  // Escape with nothing else to cancel leaves Full Screen (CANVAS-STAGE-029).
  useEffect(() => {
    if (!focus) return;
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || typing(eventTarget(e)))
        return;
      if (!isEventFor(instance, e)) return;
      if ((root.current ?? document).querySelector('dialog[open], :popover-open')) return;
      const v = session.view;
      if (v.selection.length > 0 || v.picked || v.tool !== 'select' || stage.overlay.pen) return;
      setFocusView(false, session.editor);
      focusStage();
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [focus, session, stage, focusStage, instance]);

  const openMenu = menu.open;
  const frameMenu = useCallback(
    (e: { clientX: number; clientY: number }, frame: string) => {
      const entry = session.mirror.frame(frame);
      if (!entry || entry.page !== session.view.page) return;
      // On a selected frame, the menu is all the selected frames'; else it alone, selected.
      if (!session.view.selection.includes(frame)) session.select([frame]);
      const locked = session.view.selection.length === 1 && entry.locked;
      const cx: ActionContext = { session, source: 'context', target: { frame } };
      openMenu(
        e,
        contextEntries(locked ? FRAME.filter((id) => id === LINE || LOCKED.has(id)) : FRAME, cx),
      );
    },
    [session, openMenu],
  );

  const stageMenu = useCallback(
    (e: React.MouseEvent, target: { frame?: string | undefined }) => {
      if (target.frame) {
        frameMenu(e, target.frame);
        return;
      }
      const point = toDesign(session.view.camera, stage.toStage(e));
      const cx: ActionContext = { session, source: 'context', point };
      openMenu(e, contextEntries(GROUND, cx));
    },
    [session, stage, frameMenu, openMenu],
  );

  return (
    <div
      ref={root}
      className="cv-editor"
      data-viewing={viewing || undefined}
      inert={pending || undefined}
      aria-busy={pending || undefined}
    >
      <NarrowInspectWatcher session={session} rootRef={root} />
      <Menubar session={session} present={onPresent} />
      <div className="cv-body">
        {prefs.left && !session.page ? (
          <LeftSidebar session={session} onFrameMenu={frameMenu} />
        ) : null}
        <div className="cv-stage-wrap">
          <Stage
            session={session}
            outlines={outlines}
            rulers={prefs.rulers && !(session.page && focus)}
            pixelGrid={prefs.pixelGrid}
            onContextMenu={stageMenu}
          />
          {toolbar ? <Toolbar session={session} focus={focusStage} /> : null}
        </div>
        {(session.page ? prefs.pageRight : prefs.right) ? <RightSidebar session={session} /> : null}
        {/* The extensions' panels (`ExtensionContext.openPanel`); the canvas opens none itself. */}
        <TaskPaneHost />
      </div>
      {focus ? (
        <FocusExit label={presenting ? 'Exit' : 'Exit Full Screen'} focus={focusStage} />
      ) : null}
      {menu.element}
    </div>
  );
});
