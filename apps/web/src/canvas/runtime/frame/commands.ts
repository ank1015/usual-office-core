// One handler per message the editor sends (CANVAS-EDIT-003). A request added to the protocol
// without a handler here is a type error.

import type {
  EditorMessage,
  PlacedAt,
  PortMessage,
  RequestType,
  Requests,
  Reply,
  Commands,
  Unmarked,
} from '../protocol.ts';
import { checkBleed, setBleed, syncBleedWatcher } from './bleed.ts';
import { hasOwn, reply } from './channel.ts';
import { current, flushAll, rendered, setFrame } from './commit.ts';
import { byId } from './dom.ts';
import { hitAt } from './hit.ts';
import { imageFill } from './images.ts';
import { computed, inspectIds, locate } from './inspect.ts';
import { scrollToAnchor } from './links.ts';
import { setInteracting } from './relay.ts';
import { crop } from './crop.ts';
import { moveTarget, placementsIn } from './drop.ts';
import { inspectFrame } from './inspectFrame.ts';
import { editAll, editGeometry, movable } from './move.ts';
import { pathInfo } from './paths.ts';
import { snapshot } from './snapshot.ts';
import { editable, phase } from './styles.ts';
import { endEdit, format, startEdit, styleTarget } from './text.ts';
import {
  applyUnmarked,
  patch,
  registerAsset,
  rememberLoaded,
  render,
  setGoogleFonts,
} from './morph.ts';
import { setCursor, setOutline } from './sheets.ts';
import { setStandalone } from './state.ts';
import { nextFrame } from './timers.ts';
import { linkValue, linksAgain, linksReady } from './usual.ts';

type Handler<K extends RequestType> = (
  message: Requests[K]['send'],
) => Reply<K> | Promise<Reply<K>>;

/** Hooks other modules register their requests on (text editing, gestures, exports). */
export const handlers: { [K in RequestType]: Handler<K> } = {
  'uo:render': (m) => {
    if (typeof m.html !== 'string' || !current(m.basis)) return { applied: false };
    render(
      m.html,
      Array.isArray(m.unmarked) ? m.unmarked : [],
      m.local === true,
      m.restore === true,
    );
    rendered(m.basis);
    afterRender();
    return { applied: true };
  },
  'uo:patch': (m) => {
    if (!current(m.basis) || !Array.isArray(m.ops)) return { applied: false };
    if (!patch(m.ops)) return { applied: false };
    rendered(m.basis);
    afterRender();
    return { applied: true };
  },
  'uo:hit': (m) => {
    const picked = Array.isArray(m.picked) ? m.picked : [];
    if (m.mode === 'hover') return hoverLater(m.x, m.y, picked, m.light === true);
    return hitAt(m.x, m.y, m.mode, picked, m.enter === true);
  },
  'uo:inspect': (m) => inspectIds(list(m.elements)),
  'uo:computed': (m) => computed(list(m.elements), list(m.properties), m.fromTextRun === true),
  'uo:locate': (m) => locate(list(m.elements)),
  'uo:inspect-frame': (m) => inspectFrame(m),
  'uo:style': (m) => {
    const targets = (Array.isArray(m.targets) ? m.targets : []).flatMap((t) => {
      const element = byId(t.element);
      return editable(element) ? [{ element, target: t }] : [];
    });
    const ops = phase(Number(m.gesture), m.phase, () => {
      for (const { element, target } of targets) {
        if (target.styles) styleTarget(element, target.styles, m.phase);
        if (target.geometry && movable(element)) editGeometry(element, target.geometry);
      }
    });
    const infos =
      m.phase === 'begin' || m.phase === 'preview'
        ? []
        : inspectIds(targets.map((t) => t.target.element));
    return ops === undefined ? { infos } : { infos, ops };
  },
  'uo:geometry': (m) => {
    const elements = list(m.elements)
      .map(byId)
      .filter((el): el is Element => el !== null);
    const ops = phase(Number(m.gesture), m.phase, () => {
      editAll(elements, m.edit);
    });
    return ops === undefined ? {} : { ops };
  },
  'uo:move-target': (m) => moveTarget(list(m.elements), Number(m.x), Number(m.y)),
  'uo:drag-step': (m) => {
    const targets = (Array.isArray(m.targets) ? m.targets : []).flatMap((t) => {
      const element = byId(t.element);
      return editable(element) ? [{ element, target: t }] : [];
    });
    phase(Number(m.gesture), 'preview', () => {
      for (const { element, target } of targets) {
        if (target.styles) styleTarget(element, target.styles, 'preview');
        if (target.geometry && movable(element)) editGeometry(element, target.geometry);
      }
    });
    const move = moveTarget(list(m.elements), Number(m.x), Number(m.y));
    const located = locate(list(m.locate));
    return { move, located };
  },
  'uo:placements': (m) => placementsIn(list(m.elements), String(m.parent), placedAt(m.at)),
  'uo:edit': (m) => startEdit(m),
  'uo:edit-end': () => {
    endEdit(null);
    return {};
  },
  'uo:format': (m) => format(m),
  'uo:image': (m) => {
    const element = byId(m.element);
    return element ? imageFill(element) : null;
  },
  'uo:crop': (m) => crop(m),
  'uo:path': (m) => pathInfo(m),
  'uo:settle': () => {
    flushAll();
    return {};
  },
  'uo:snapshot': (m) => snapshot(m),
};

/** Listeners other modules add for what follows every render. */
export const renderListeners = new Set<() => void>();

function afterRender(): void {
  for (const listener of renderListeners) listener();
  checkBleed();
}

/** The `at` list of `uo:placements`: finite points for named elements. */
function placedAt(value: unknown): PlacedAt[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (v): v is PlacedAt =>
      typeof v === 'object' &&
      v !== null &&
      typeof v.element === 'string' &&
      Number.isFinite(v.x) &&
      Number.isFinite(v.y),
  );
}

function list(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

// Hover is answered once per animation frame, for the latest point: every waiting request gets it.
let hoverPoint: { x: number; y: number; picked: string[]; light: boolean } | null = null;
let hoverWaiters: ((info: Reply<'uo:hit'>) => void)[] = [];

function hoverLater(
  x: number,
  y: number,
  picked: string[],
  light: boolean,
): Promise<Reply<'uo:hit'>> {
  const prev = hoverPoint;
  const first = prev === null;
  // If any waiter in this frame needs full HitInfo (light=false), compute full HitInfo.
  hoverPoint = { x, y, picked, light: first ? light : prev.light && light };
  const answer = new Promise<Reply<'uo:hit'>>((resolve) => hoverWaiters.push(resolve));
  if (first) {
    nextFrame(() => {
      const point = hoverPoint;
      const waiters = hoverWaiters;
      hoverPoint = null;
      hoverWaiters = [];
      const info = point
        ? hitAt(point.x, point.y, 'hover', point.picked, false, point.light)
        : null;
      for (const resolve of waiters) resolve(info);
    });
  }
  return answer;
}

const commands: { [K in keyof Commands]: (message: Commands[K]) => void } = {
  'uo:view': (m) => {
    if (typeof m.outline === 'boolean') setOutline(m.outline);
    if (m.cursor !== undefined) setCursor(m.cursor);
    if (typeof m.bleed === 'number') setBleed(m.bleed);
    if (typeof m.anchor === 'string') scrollToAnchor(m.anchor);
    if (typeof m.interact === 'boolean') setInteracting(m.interact);
    const scroll = m.scroll;
    if (scroll && Number.isFinite(scroll.dx) && Number.isFinite(scroll.dy))
      window.scrollBy({ left: scroll.dx, top: scroll.dy, behavior: 'instant' });
  },
  'uo:asset': (m) => {
    if (typeof m.id === 'string' && typeof m.sentinel === 'string' && typeof m.mime === 'string')
      registerAsset(
        m.id,
        m.sentinel,
        m.mime,
        m.bytes instanceof Uint8Array ? m.bytes : undefined,
        typeof m.url === 'string' ? m.url : undefined,
      );
  },
  'uo:gfonts': (m) => {
    if (typeof m.css === 'string') setGoogleFonts(m.css);
  },
  'uo:links-value': (m) => {
    if (typeof m.id === 'number') linkValue(m);
  },
  'uo:links-again': () => linksAgain(),
};

/** A message from the port. */
export function handle(data: unknown): void {
  if (typeof data !== 'object' || data === null || !hasOwn(data, 'type')) return;
  const message = data as EditorMessage;
  const type = message.type;
  if (type === 'uo:view') {
    commands['uo:view'](message);
    return;
  }
  if (type === 'uo:asset') {
    commands['uo:asset'](message);
    return;
  }
  if (type === 'uo:gfonts') {
    commands['uo:gfonts'](message);
    return;
  }
  if (type === 'uo:links-value') {
    commands['uo:links-value'](message);
    return;
  }
  if (type === 'uo:links-again') {
    commands['uo:links-again'](message);
    return;
  }
  if (!hasOwn(handlers, type)) return;
  const reqId = (message as { reqId?: unknown }).reqId;
  const run = handlers[type] as Handler<RequestType>;
  let result: unknown;
  try {
    result = run(message as Requests[RequestType]['send']);
  } catch {
    result = null;
  }
  const send = (value: unknown) => {
    if (typeof reqId === 'number') reply(type, reqId, value as Reply<typeof type>);
  };
  if (result instanceof Promise) result.then(send, () => send(null));
  else send(result);
}

let unmarkedAtStart: readonly Unmarked[] = [];

/** The port arrived: the frame, its basis, and the ids of implied elements once parsed. */
export function started(message: PortMessage): void {
  setFrame(typeof message.frame === 'string' ? message.frame : '', Number(message.basis) || 0);
  const isStandalone = message.standalone === true;
  setStandalone(isStandalone);
  syncBleedWatcher(isStandalone);
  unmarkedAtStart = Array.isArray(message.unmarked) ? message.unmarked : [];
  // The channel starts the runtime once the document is parsed.
  applyUnmarked(document, unmarkedAtStart);
  rememberLoaded();
  afterRender();
  linksReady();
}
