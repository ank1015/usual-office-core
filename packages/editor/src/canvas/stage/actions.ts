// The stage's commands (CANVAS-STAGE-002, -033): Edit, View, Insert and Arrange items, the
// tools, nudging, stepping through frames and pages, and Help. Other parts add theirs (the
// clipboard's `edit.cut`, `edit.copy`, `edit.paste`, `edit.pasteOver`, `edit.pasteReplace`,
// `edit.copyPng` and `file.export` are CANVAS-IO's).
import type { Op } from '@usual-office/core/canvas';

import { setFocusView } from '../../doc/focusView.ts';
import { actions, type ActionContext, type CanvasAction } from '../actions.ts';
import type { CanvasSession, ToolId } from '../session.ts';
import { copyCanvasLink } from '../shell/address.ts';
import { openFind } from '../shell/FindDialog.tsx';
import { isBuiltIn } from '../../extensions/registry.ts';
import { openCanvasShortcuts } from '../shell/shortcuts.tsx';
import { focusCanvasSearch } from '../shell/SearchBox.tsx';
import { canvasPrefs, getSessionView, setCanvasPrefs, setSessionView } from '../shell/prefs.ts';
import { canOpenAsPage, openAsPage } from '../page/openAsPage.ts';
import { present } from '../shell/present.ts';
import { fitBoxOf, ZOOM_STEP } from './camera.ts';
import { stageOf } from './controller.ts';
import { FRAME_SOURCE } from './drawing.ts';
import { dropPath } from './pen.ts';
import {
  alignFrames,
  counted,
  deleteFrames,
  distributeFrames,
  hideOthers,
  movable,
  moveToPage,
  newId,
  packFrames,
  pageFrames,
  restack,
  rotateFrames,
  roundFrames,
  selectAll,
  selectedFrames,
  selectInverse,
  tidyFrames,
  toggleHidden,
  toggleLocked,
} from './frames.ts';

const some = ({ session }: ActionContext) => session.view.selection.length > 0;
const movableCount = ({ session }: ActionContext) => movable(session).length;
const frameOnly = (cx: ActionContext) => cx.session.view.picked === null;
// Full Screen's state is the workbook's (doc/focusView.ts); outside React it is read here.
// The editor's own Full Screen: its root holds the screen that is in it.
const fullScreen = ({ session }: ActionContext) =>
  (session.host?.root.current ?? document).querySelector('.editor[data-focus]') !== null;
const inContext = (cx: ActionContext) => cx.source !== 'context';

/**
 * With elements picked, a frame command that has an element twin runs it (CANVAS-EDIT's
 * `element.*`, registered without a menu): the one menu item does both.
 */
function twin(id: string) {
  return {
    enabled: (cx: ActionContext) => {
      const action = actions.get(id);
      return !!action && actions.enabled(action, cx);
    },
    run: (cx: ActionContext) => void actions.run(id, cx),
  };
}

/** Frames-only `enabled` and `run`, or the element twin's with elements picked. */
function orElements(
  id: string,
  enabled: (cx: ActionContext) => boolean,
  run: (cx: ActionContext) => void,
): Pick<CanvasAction, 'enabled' | 'run'> {
  const element = twin(id);
  return {
    enabled: (cx) => (frameOnly(cx) ? enabled(cx) : element.enabled(cx)),
    run: (cx) => (frameOnly(cx) ? run(cx) : element.run(cx)),
  };
}

/**
 * The last ⌘D's copies and where their frames were, for Figma's repeat: ⌘D on copies that were
 * moved since places the next copies at the same offset from them (CANVAS-STAGE-017).
 */
// By session: each editor's canvas tab has its own.
const repeats = new WeakMap<CanvasSession, { copies: string[]; from: Map<string, Point> }>();

type Point = { x: number; y: number };

function duplicateSelection(session: CanvasSession): void {
  const frames = selectedFrames(session);
  const [first] = frames;
  if (!first) return;
  const last = repeats.get(session);
  const ids = frames.map((f) => f.id);
  const was =
    last && last.copies.length === ids.length && ids.every((id) => last.copies.includes(id))
      ? last.from.get(first.id)
      : undefined;
  const offset = was ? { dx: first.x - was.x, dy: first.y - was.y } : null;
  const copies = frames.map((f) => ({
    frame: f.id,
    id: newId('f'),
    ...(offset && { x: f.x + offset.dx, y: f.y + offset.dy }),
  }));
  const applied = session.apply(
    { type: 'duplicateFrames', frames: copies },
    { select: copies.map((c) => c.id) },
  );
  if (!applied) return;
  repeats.set(session, {
    copies: copies.map((c) => c.id),
    from: new Map(copies.map((c, i) => [c.id, { x: frames[i]?.x ?? 0, y: frames[i]?.y ?? 0 }])),
  });
}

/** Steps through frames in reading order (N, ⇧N, End, Home; CANVAS-STAGE-012). */
function stepFrame(session: CanvasSession, by: 1 | -1, fly: boolean): void {
  const order = session.canvas.readingOrder(session.view.page, {
    hidden: false,
    standalone: false,
  });
  if (order.length === 0) return;
  const [only, ...rest] = session.view.selection;
  const current = only !== undefined && rest.length === 0 ? order.indexOf(only) : -1;
  const next =
    current === -1
      ? by === 1
        ? 0
        : order.length - 1
      : (current + by + order.length) % order.length;
  const id = order[next];
  if (!id) return;
  session.select([id]);
  const frame = session.canvas.frame(id);
  const stage = stageOf(session);
  if (fly) stage.flyTo(fitBoxOf(frame, !frame.standalone));
  else stage.centreOn(fitBoxOf(frame, false));
}

/** Tab and ⇧Tab: the next frame in the Layers order (front first), round at the ends. */
function stepLayer(session: CanvasSession, by: 1 | -1): void {
  const rows = pageFrames(session)
    .toReversed()
    .filter((f) => !f.hidden);
  if (rows.length === 0) return;
  const current =
    session.view.selection.length === 1
      ? rows.findIndex((f) => f.id === session.view.selection[0])
      : -1;
  const next =
    current === -1 ? (by === 1 ? 0 : rows.length - 1) : (current + by + rows.length) % rows.length;
  const row = rows[next];
  if (row) session.select([row.id]);
}

/** PageUp and PageDown: the previous or next page, not round. */
function stepPage(session: CanvasSession, by: 1 | -1): void {
  const pages = session.canvas.pages();
  const at = pages.findIndex((p) => p.id === session.view.page);
  const next = pages[at + by];
  if (next) session.showPage(next.id);
}

/** Nudging (CANVAS-STAGE-014): 1 px, 10 with Shift; presses join within 1,500 ms. */
function nudge(cx: ActionContext, dx: number, dy: number): void {
  const step = cx.event?.shiftKey ? 10 : 1;
  const frames = movable(cx.session);
  if (frames.length === 0) return;
  const ids = frames.map((f) => f.id).toSorted();
  cx.session.apply(
    frames.map((f): Op => ({
      type: 'updateFrame',
      frame: f.id,
      x: f.x + dx * step,
      y: f.y + dy * step,
    })),
    { join: `nudge:frames:${ids.join(',')}` },
  );
}

/** Escape (CANVAS-STAGE-007, -010): the pen's draft, then the tool, then the selection. */
function escape(session: CanvasSession): void {
  const stage = stageOf(session);
  if (stage.overlay.pen) return dropPath(stage);
  if (stage.guide) {
    stage.guide = undefined;
    stage.setOverlay({});
    return;
  }
  if (session.view.tool !== 'select') return session.setTool('select');
  if (session.view.picked) return session.pick(null);
  session.select([]);
}

function escapable(session: CanvasSession): boolean {
  const stage = stageOf(session);
  return (
    !!stage.overlay.pen ||
    !!stage.guide ||
    session.view.tool !== 'select' ||
    session.view.picked !== null ||
    session.view.selection.length > 0
  );
}

/** Delete: the selected guide (CANVAS-STAGE-020), else the unlocked selected frames. */
function deleteSelection(session: CanvasSession): void {
  const stage = stageOf(session);
  if (stage.guide && stage.rulers) {
    const guide = stage.guide;
    stage.guide = undefined;
    session.apply({ type: 'removeGuide', guide });
    return;
  }
  deleteFrames(session);
}

/** New Frame (Insert, and the ground's menu at the click). */
function newFrame(cx: ActionContext): void {
  const id = newId('f');
  const at = cx.point;
  cx.session.apply(
    {
      type: 'addFrame',
      id,
      page: cx.session.view.page,
      html: FRAME_SOURCE,
      ...(at && { x: Math.round(at.x), y: Math.round(at.y) }),
    },
    { select: [id] },
  );
  const frame = cx.session.canvas.frame(id);
  if (!at) stageOf(cx.session).flyTo(fitBoxOf(frame));
}

const TOOL_KEYS: readonly [ToolId, string, string][] = [
  ['select', 'Select', 'v'],
  ['hand', 'Hand', 'h'],
  ['frame', 'Frame', 'f'],
  ['rectangle', 'Rectangle', 'r'],
  ['ellipse', 'Ellipse', 'o'],
  ['pen', 'Pen', 'p'],
  ['text', 'Text', 't'],
  ['interact', 'Interact', 'i'],
];

function toggle(
  id: string,
  label: string,
  keys: string[],
  order: number,
  get: (cx: ActionContext) => boolean,
  set: (on: boolean, cx: ActionContext) => void,
): CanvasAction {
  return {
    id,
    label,
    menu: 'view',
    section: 'show',
    order,
    group: 'View',
    keys,
    checked: get,
    run: (cx) => set(!get(cx), cx),
  };
}

const stage = (cx: ActionContext) => stageOf(cx.session);

export function register(): void {
  actions.register(
    // Edit.
    {
      id: 'edit.undo',
      label: 'Undo',
      menu: 'edit',
      section: 'undo',
      order: 100,
      group: 'Edit',
      keys: ['Mod+z'],
      edits: true,
      enabled: ({ session }) => session.view.canUndo,
      run: ({ session }) => session.undo(),
    },
    {
      id: 'edit.redo',
      label: 'Redo',
      menu: 'edit',
      section: 'undo',
      order: 110,
      group: 'Edit',
      keys: ['Mod+Shift+z', 'other:Ctrl+y'],
      edits: true,
      enabled: ({ session }) => session.view.canRedo,
      run: ({ session }) => session.redo(),
    },
    {
      id: 'edit.copyLink',
      // The frame menu names what it copies (CANVAS-IO-002).
      label: ({ source, target }) =>
        source === 'context' && target?.frame ? 'Copy Link to Frame' : 'Copy Link',
      menu: 'edit',
      section: 'clipboard',
      order: 270,
      group: 'Edit',
      keys: ['Mod+l'],
      run: ({ session, target }) => {
        const frame =
          target?.frame ??
          (session.view.selection.length === 1 ? session.view.selection[0] : undefined);
        void copyCanvasLink(session, { page: session.view.page, ...(frame && { frame }) });
      },
    },
    {
      id: 'edit.duplicate',
      label: ({ session }) => counted('Duplicate', session.view.selection.length),
      menu: 'edit',
      section: 'duplicate',
      order: 300,
      group: 'Edit',
      keys: ['Mod+d'],
      edits: true,
      enabled: (cx) => some(cx) && frameOnly(cx),
      // With elements picked, the Edit menu shows theirs (CANVAS-EDIT's element.duplicate).
      hidden: (cx) => !frameOnly(cx),
      run: ({ session }) => duplicateSelection(session),
    },
    {
      id: 'edit.delete',
      label: ({ session }) => counted('Delete', movable(session).length),
      menu: 'edit',
      section: 'duplicate',
      order: 310,
      group: 'Edit',
      keys: ['Backspace', 'Delete'],
      edits: true,
      enabled: (cx) =>
        (frameOnly(cx) && movableCount(cx) > 0) || (!!stage(cx).guide && stage(cx).rulers),
      hidden: (cx) => !frameOnly(cx),
      run: ({ session }) => deleteSelection(session),
    },
    {
      id: 'edit.find',
      label: 'Find',
      menu: 'edit',
      section: 'find',
      order: 400,
      group: 'Edit',
      keys: ['Mod+f'],
      anywhere: true,
      // Find is a built-in a host may replace (extensions/builtIns.ts).
      hidden: ({ session }) => !isBuiltIn(session.editor, 'usual-office.find'),
      run: ({ session }) => openFind(session, 'find'),
    },
    {
      id: 'edit.replace',
      label: 'Replace',
      menu: 'edit',
      section: 'find',
      order: 410,
      group: 'Edit',
      keys: ['mac:Mod+Alt+KeyF', 'other:Ctrl+h'],
      anywhere: true,
      edits: true,
      hidden: ({ session }) => !isBuiltIn(session.editor, 'usual-office.find'),
      run: ({ session }) => openFind(session, 'replace'),
    },
    {
      id: 'edit.selectAll',
      label: 'Select All',
      menu: 'edit',
      section: 'select',
      order: 500,
      group: 'Edit',
      keys: ['Mod+a'],
      // With elements picked: their siblings (CANVAS-EDIT-008).
      ...orElements(
        'element.selectAll',
        () => true,
        ({ session }) => selectAll(session),
      ),
    },
    {
      id: 'edit.selectNone',
      label: 'Select None',
      menu: 'edit',
      section: 'select',
      order: 510,
      group: 'Edit',
      keys: ['Escape'],
      enabled: ({ session }) => escapable(session),
      run: ({ session }) => escape(session),
    },
    {
      id: 'edit.selectInverse',
      label: 'Select Inverse',
      menu: 'edit',
      section: 'select',
      order: 520,
      group: 'Edit',
      keys: ['Mod+Shift+a'],
      ...orElements(
        'element.selectInverse',
        () => true,
        ({ session }) => selectInverse(session),
      ),
    },

    // View.
    {
      id: 'view.zoomIn',
      label: 'Zoom In',
      menu: 'view',
      section: 'zoom',
      order: 100,
      group: 'View',
      keys: ['Mod+=', 'Mod++'],
      anywhere: true,
      run: (cx) => stage(cx).zoomBy(ZOOM_STEP),
    },
    {
      id: 'view.zoomOut',
      label: 'Zoom Out',
      menu: 'view',
      section: 'zoom',
      order: 110,
      group: 'View',
      keys: ['Mod+-'],
      anywhere: true,
      run: (cx) => stage(cx).zoomBy(1 / ZOOM_STEP),
    },
    {
      id: 'view.zoom100',
      label: '100%',
      menu: 'view',
      section: 'zoom',
      order: 120,
      group: 'View',
      keys: ['Mod+0'],
      keywords: ['zoom to 100%', 'actual size'],
      anywhere: true,
      run: (cx) => stage(cx).zoomTo(1),
    },
    {
      id: 'view.zoomToFit',
      label: 'Zoom to Fit',
      menu: 'view',
      section: 'zoom',
      order: 130,
      group: 'View',
      keys: ['Shift+Digit1'],
      run: (cx) => stage(cx).zoomToFit(),
    },
    {
      id: 'view.zoomToSelection',
      label: 'Zoom to Selection',
      menu: 'view',
      section: 'zoom',
      order: 140,
      group: 'View',
      keys: ['Shift+Digit2'],
      enabled: some,
      run: (cx) => stage(cx).zoomToSelection(),
    },
    toggle(
      'view.rulers',
      'Rulers',
      ['Shift+r'],
      200,
      () => canvasPrefs().rulers,
      (rulers) => setCanvasPrefs({ rulers }),
    ),
    toggle(
      'view.pixelGrid',
      'Pixel Grid',
      ['Shift+Quote'],
      210,
      () => canvasPrefs().pixelGrid,
      (pixelGrid) => setCanvasPrefs({ pixelGrid }),
    ),
    toggle(
      'view.outlines',
      'Outlines',
      ['mac:Mod+y'],
      220,
      (cx) => getSessionView(cx.session).outlines,
      (outlines, cx) => setSessionView(cx.session, { outlines }),
    ),
    toggle(
      'view.left',
      'Pages and Layers',
      ['Alt+Digit1'],
      230,
      () => canvasPrefs().left,
      (left) => setCanvasPrefs({ left }),
    ),
    {
      ...toggle(
        'view.right',
        'Right Sidebar',
        ['Alt+Digit2'],
        240,
        () => canvasPrefs().right,
        (right) => setCanvasPrefs({ right }),
      ),
      // An HTML tab keeps its own.
      checked: (cx) => (cx.session.page ? canvasPrefs().pageRight : canvasPrefs().right),
      run: (cx) =>
        cx.session.page
          ? setCanvasPrefs({ pageRight: !canvasPrefs().pageRight })
          : setCanvasPrefs({ right: !canvasPrefs().right }),
    },
    {
      id: 'view.previousPage',
      label: 'Previous Page',
      menu: 'view',
      section: 'step',
      order: 300,
      group: 'View',
      keys: ['PageUp'],
      enabled: ({ session }) => session.mirror.pages[0]?.id !== session.view.page,
      run: ({ session }) => stepPage(session, -1),
    },
    {
      id: 'view.nextPage',
      label: 'Next Page',
      menu: 'view',
      section: 'step',
      order: 310,
      group: 'View',
      keys: ['PageDown'],
      enabled: ({ session }) => session.mirror.pages.at(-1)?.id !== session.view.page,
      run: ({ session }) => stepPage(session, 1),
    },
    {
      id: 'view.previousFrame',
      label: 'Previous Frame',
      menu: 'view',
      section: 'step',
      order: 320,
      group: 'View',
      keys: ['Shift+n'],
      run: ({ session }) => stepFrame(session, -1, true),
    },
    {
      id: 'view.nextFrame',
      label: 'Next Frame',
      menu: 'view',
      section: 'step',
      order: 330,
      group: 'View',
      keys: ['n'],
      run: ({ session }) => stepFrame(session, 1, true),
    },
    {
      id: 'view.nextFrameInPlace',
      label: 'Next without zoom',
      group: 'View',
      keys: ['End'],
      run: ({ session }) => stepFrame(session, 1, false),
    },
    {
      id: 'view.previousFrameInPlace',
      label: 'Previous without zoom',
      group: 'View',
      keys: ['Home'],
      run: ({ session }) => stepFrame(session, -1, false),
    },
    {
      id: 'view.nextLayer',
      label: 'Next Layer',
      keys: ['Tab'],
      hidden: () => true,
      enabled: frameOnly,
      run: ({ session }) => stepLayer(session, 1),
    },
    {
      id: 'view.previousLayer',
      label: 'Previous Layer',
      keys: ['Shift+Tab'],
      hidden: () => true,
      enabled: frameOnly,
      run: ({ session }) => stepLayer(session, -1),
    },
    {
      id: 'view.viewing',
      label: 'Viewing Mode',
      menu: 'view',
      section: 'mode',
      order: 400,
      group: 'View',
      checked: ({ session }) => session.viewing,
      run: ({ session }) => session.setMode(session.viewing ? 'editing' : 'viewing'),
    },
    {
      id: 'view.present',
      label: 'Present',
      menu: 'view',
      section: 'present',
      order: 500,
      group: 'View',
      keys: ['mac:Mod+Alt+Enter', 'other:Ctrl+Alt+Enter'],
      anywhere: true,
      run: ({ session }) => present(session),
    },
    {
      id: 'view.fullScreen',
      label: 'Full Screen',
      menu: 'view',
      section: 'present',
      order: 510,
      group: 'View',
      keys: ['Mod+Period', 'Mod+Backslash'],
      anywhere: true,
      checked: fullScreen,
      run: (cx) => setFocusView(!fullScreen(cx), cx.session.editor),
    },

    // Insert.
    {
      id: 'insert.newFrame',
      label: 'New Frame',
      menu: 'insert',
      section: 'new',
      order: 100,
      group: 'Insert',
      edits: true,
      run: newFrame,
    },

    // Tools.
    ...TOOL_KEYS.map(([tool, label, key]): CanvasAction => ({
      id: `tool.${tool}`,
      label,
      group: 'Tools',
      keys: [key],
      enabled: ({ session }) => !session.viewing || tool === 'select' || tool === 'hand',
      run: ({ session }) => {
        if (session.view.mode === 'comment') session.setMode('editing');
        session.setTool(tool);
      },
    })),
    {
      id: 'tool.comment',
      label: 'Comment',
      group: 'Tools',
      keys: ['c'],
      run: ({ session }) =>
        session.setMode(session.view.mode === 'comment' ? 'editing' : 'comment'),
    },

    // Arrange.
    ...(
      [
        ['front', 'Bring to Front', ['BracketRight', 'Mod+Alt+BracketRight']],
        ['forward', 'Bring Forward', ['Mod+BracketRight']],
        ['backward', 'Send Backward', ['Mod+BracketLeft']],
        ['back', 'Send to Back', ['BracketLeft', 'Mod+Alt+BracketLeft']],
      ] as const
    ).flatMap(([move, label, keys], i): CanvasAction[] => [
      {
        id: `arrange.${move}`,
        label,
        menu: 'arrange',
        section: 'order',
        order: 100 + i * 10,
        group: 'Arrange',
        keys,
        edits: true,
        enabled: (cx) => frameOnly(cx) && movableCount(cx) > 0,
        // With elements picked, the Arrange menu shows theirs (element.front and the rest).
        hidden: (cx) => !frameOnly(cx),
        run: ({ session }) => restack(session, move),
      },
      {
        id: `arrange.order.${move}`,
        label,
        submenu: 'Order',
        edits: true,
        hidden: inContext,
        enabled: (cx) => movableCount(cx) > 0,
        run: ({ session }) => restack(session, move),
      },
    ]),
    {
      id: 'arrange.order',
      label: 'Order',
      hidden: inContext,
      run: () => undefined,
    },
    ...(
      [
        ['left', 'Align Left', 'Alt+KeyA'],
        ['center', 'Align Center', 'Alt+KeyH'],
        ['right', 'Align Right', 'Alt+KeyD'],
        ['top', 'Align Top', 'Alt+KeyW'],
        ['middle', 'Align Middle', 'Alt+KeyV'],
        ['bottom', 'Align Bottom', 'Alt+KeyS'],
      ] as const
    ).map(([kind, label, key], i): CanvasAction => ({
      id: `arrange.align.${kind}`,
      label,
      menu: 'arrange',
      section: 'align',
      order: 200 + i,
      group: 'Arrange',
      keys: [key],
      edits: true,
      enabled: (cx) => frameOnly(cx) && movableCount(cx) >= 2,
      hidden: (cx) => !frameOnly(cx),
      run: ({ session }) => alignFrames(session, kind),
    })),
    ...(
      [
        ['horizontal', 'Horizontal Spacing', ['mac:Ctrl+Alt+KeyH']],
        ['vertical', 'Vertical Spacing', ['mac:Ctrl+Alt+KeyV']],
        ['left', 'Left Edges', []],
        ['centers', 'Centers', []],
        ['right', 'Right Edges', []],
        ['top', 'Top Edges', []],
        ['middles', 'Middles', []],
        ['bottom', 'Bottom Edges', []],
      ] as const
    ).map(([kind, label, keys], i): CanvasAction => ({
      id: `arrange.distribute.${kind}`,
      label,
      menu: 'arrange',
      section: 'align',
      submenu: 'Distribute',
      order: 210 + i / 100,
      group: 'Arrange',
      keys,
      keywords: [`distribute ${label}`],
      edits: true,
      ...orElements(
        `element.distribute.${kind}`,
        (cx) => movableCount(cx) >= 3,
        ({ session }) => distributeFrames(session, kind),
      ),
    })),
    {
      id: 'arrange.tidy',
      label: 'Tidy Up',
      menu: 'arrange',
      section: 'align',
      order: 220,
      group: 'Arrange',
      keys: ['mac:Ctrl+Alt+KeyT'],
      edits: true,
      ...orElements(
        'element.tidy',
        (cx) => movableCount(cx) >= 2,
        ({ session }) => tidyFrames(session),
      ),
    },
    ...(
      [
        ['horizontal', 'Horizontal'],
        ['vertical', 'Vertical'],
      ] as const
    ).map(([axis, label], i): CanvasAction => ({
      id: `arrange.pack.${axis}`,
      label,
      menu: 'arrange',
      section: 'align',
      submenu: 'Pack',
      order: 230 + i / 100,
      group: 'Arrange',
      keywords: [`pack ${label}`],
      edits: true,
      ...orElements(
        `element.pack.${axis}`,
        (cx) => movableCount(cx) >= 2,
        ({ session }) => packFrames(session, axis),
      ),
    })),
    ...(
      [
        ['left', 'Rotate 90° Left', -90],
        ['right', 'Rotate 90° Right', 90],
        ['half', 'Rotate 180°', 180],
      ] as const
    ).map(([name, label, by], i): CanvasAction => ({
      id: `arrange.rotate.${name}`,
      label,
      menu: 'arrange',
      section: 'rotate',
      order: 300 + i,
      group: 'Arrange',
      edits: true,
      ...orElements(
        `element.rotate.${name}`,
        (cx) => movableCount(cx) > 0,
        ({ session }) => rotateFrames(session, by),
      ),
    })),
    {
      id: 'arrange.hide',
      label: ({ session }) => {
        const frames = selectedFrames(session);
        const all = frames.length > 0 && frames.every((f) => f.hidden);
        return counted(all ? 'Show' : 'Hide', frames.length);
      },
      menu: 'arrange',
      section: 'show',
      order: 400,
      group: 'Arrange',
      keys: ['Mod+Shift+h'],
      keywords: ['hide or show', 'show'],
      edits: true,
      enabled: (cx) => frameOnly(cx) && some(cx),
      hidden: (cx) => !frameOnly(cx),
      run: ({ session }) => toggleHidden(session),
    },
    {
      id: 'arrange.hideOthers',
      label: 'Hide Others',
      menu: 'arrange',
      section: 'show',
      order: 410,
      group: 'Arrange',
      edits: true,
      ...orElements(
        'element.hideOthers',
        (cx) => some(cx),
        ({ session }) => hideOthers(session),
      ),
    },
    {
      id: 'arrange.lock',
      label: ({ session }) => {
        const frames = selectedFrames(session);
        const all = frames.length > 0 && frames.every((f) => f.locked);
        return counted(all ? 'Unlock' : 'Lock', frames.length);
      },
      menu: 'arrange',
      section: 'show',
      order: 420,
      group: 'Arrange',
      keys: ['Mod+Shift+l'],
      keywords: ['lock or unlock', 'unlock'],
      edits: true,
      enabled: (cx) => frameOnly(cx) && some(cx),
      hidden: (cx) => !frameOnly(cx),
      run: ({ session }) => toggleLocked(session),
    },
    {
      id: 'arrange.moveToPage',
      label: 'Move to Page',
      hidden: inContext,
      run: () => undefined,
    },
    {
      id: 'arrange.round',
      label: 'Round to Pixel',
      menu: 'arrange',
      section: 'round',
      order: 600,
      group: 'Arrange',
      edits: true,
      ...orElements(
        'element.round',
        (cx) => movableCount(cx) > 0,
        ({ session }) => roundFrames(session),
      ),
    },
    ...(
      [
        ['Left', -1, 0],
        ['Right', 1, 0],
        ['Up', 0, -1],
        ['Down', 0, 1],
      ] as const
    ).map(([name, dx, dy]): CanvasAction => ({
      id: `arrange.nudge${name}`,
      label: `Nudge ${name}`,
      group: 'Arrange',
      keys: [`Arrow${name}`, `Shift+Arrow${name}`],
      hidden: () => true,
      edits: true,
      enabled: (cx) => frameOnly(cx) && movableCount(cx) > 0,
      run: (cx) => nudge(cx, dx, dy),
    })),

    // Frames.
    {
      id: 'frame.openAsHtml',
      label: 'Open as HTML Tab',
      menu: 'object',
      section: 'page',
      order: 900,
      group: 'Object',
      keywords: ['html', 'page', 'tab'],
      enabled: ({ session }) =>
        session.view.selection.length === 1 && canOpenAsPage(session, session.view.selection[0]),
      run: ({ session }) => {
        const frame = session.view.selection[0];
        if (frame) void openAsPage(session, frame);
      },
    },
    {
      id: 'frame.rename',
      label: 'Rename',
      hidden: ({ source }) => source !== 'context',
      edits: true,
      enabled: ({ session }) =>
        session.view.selection.length === 1 && !selectedFrames(session)[0]?.locked,
      run: (cx) => stage(cx).setOverlay({ rename: cx.session.view.selection[0] }),
    },
    {
      id: 'file.versionHistory',
      label: 'Version History…',
      group: 'File',
      keywords: ['versions', 'restore'],
      // Version history is a built-in a host may replace (extensions/builtIns.ts).
      hidden: ({ session }) => !isBuiltIn(session.editor, 'usual-office.version-history'),
      enabled: ({ session }) => session.view.selection.length === 1,
      run: ({ session }) => {
        const frame = session.view.selection[0];
        if (frame)
          void import('../shell/VersionHistory.tsx').then((m) =>
            m.openVersionHistory(session, frame),
          );
      },
    },

    // Help.
    {
      id: 'help.shortcuts',
      label: 'Keyboard Shortcuts',
      menu: 'help',
      section: 'help',
      order: 100,
      group: 'Help',
      keys: ['Mod+Slash', 'Ctrl+Shift+Slash'],
      anywhere: true,
      run: ({ session }) => openCanvasShortcuts(session),
    },
    {
      id: 'help.search',
      label: 'Search Commands',
      menu: 'help',
      section: 'help',
      order: 110,
      group: 'Help',
      keys: ['Alt+KeyQ', 'Mod+k'],
      anywhere: true,
      run: (cx) => focusCanvasSearch(cx.session),
    },
  );
}

/**
 * Move to Page › (CANVAS-STAGE-024): one item per other page, made again when the pages
 * change. Returns the function that takes them away.
 */
export function registerMoveToPage(session: CanvasSession): () => void {
  let remove: (() => void) | undefined;
  let names = '';
  const update = () => {
    const pages = session.canvas.pages();
    const key = pages.map((p) => `${p.id}\u0000${p.name}`).join('\u0001');
    if (key === names) return;
    names = key;
    remove?.();
    remove = actions.register(
      ...pages.map((p, i): CanvasAction => ({
        id: `arrange.moveToPage.${p.id}`,
        label: p.name,
        menu: 'arrange',
        section: 'page',
        submenu: 'Move to Page',
        order: 500 + i / 1000,
        group: 'Arrange',
        keywords: [`move to page ${p.name}`],
        edits: true,
        hidden: (cx) => cx.session.view.page === p.id,
        enabled: (cx) => movableCount(cx) > 0,
        run: (cx) => moveToPage(cx.session, p.id),
      })),
    );
  };
  update();
  const stop = session.onApplied(update);
  return () => {
    stop();
    remove?.();
  };
}
