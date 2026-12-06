// One handler per message the editor sends (CANVAS-EDIT-003). A request added to the protocol
// without a handler here is a type error.

import type {
  EditorMessage,
  PortMessage,
  RequestType,
  Requests,
  Reply,
  Commands,
  Unmarked,
} from '../protocol.ts';
import { checkBleed, setBleed } from './bleed.ts';
import { hasOwn, reply } from './channel.ts';
import { current, flushAll, setFrame } from './commit.ts';
import { byId } from './dom.ts';
import { hitAt } from './hit.ts';
import { imageFill } from './images.ts';
import { computed, inspectIds, locate } from './inspect.ts';
import { scrollToAnchor } from './links.ts';
import { editAll, editGeometry, movable } from './move.ts';
import { editable, phase } from './styles.ts';
import { endEdit, format, startEdit, styleTarget } from './text.ts';
import { applyUnmarked, render } from './morph.ts';
import { setCursor, setOutline } from './sheets.ts';
import { setStandalone } from './state.ts';
import { nextFrame } from './timers.ts';

type Handler<K extends RequestType> = (
  message: Requests[K]['send'],
) => Reply<K> | Promise<Reply<K>>;

/** Hooks other modules register their requests on (text editing, gestures, exports). */
export const handlers: { [K in RequestType]: Handler<K> } = {
  'uo:render': (m) => {
    if (typeof m.html !== 'string' || !current(m.basis)) return { applied: false };
    render(m.html, Array.isArray(m.unmarked) ? m.unmarked : []);
    afterRender();
    return { applied: true };
  },
  'uo:hit': (m) => {
    const picked = Array.isArray(m.picked) ? m.picked : [];
    if (m.mode === 'hover') return hoverLater(m.x, m.y, picked);
    return hitAt(m.x, m.y, m.mode, picked, m.enter === true);
  },
  'uo:inspect': (m) => inspectIds(list(m.elements)),
  'uo:computed': (m) => computed(list(m.elements), list(m.properties), m.fromTextRun === true),
  'uo:locate': (m) => locate(list(m.elements)),
  'uo:inspect-frame': () => emptyInspection(),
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
  'uo:move-target': () => ({ free: true }),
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
  'uo:crop': () => ({}),
  'uo:path': () => null,
  'uo:settle': () => {
    flushAll();
    return {};
  },
  'uo:snapshot': () => null,
};

/** Listeners other modules add for what follows every render. */
export const renderListeners = new Set<() => void>();

function afterRender(): void {
  for (const listener of renderListeners) listener();
  checkBleed();
}

function list(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

function emptyInspection(): Reply<'uo:inspect-frame'> {
  return {
    document: { title: document.title, width: 0, height: 0, sourceBytes: 0 },
    design: {
      colors: [],
      backgrounds: [],
      fonts: [],
      fontSizes: [],
      radii: [],
      shadows: [],
      cssVariables: {},
    },
    elements: [],
    problems: [],
    problemCount: 0,
  };
}

// Hover is answered once per animation frame, for the latest point: every waiting request gets it.
let hoverPoint: { x: number; y: number; picked: string[] } | null = null;
let hoverWaiters: ((info: Reply<'uo:hit'>) => void)[] = [];

function hoverLater(x: number, y: number, picked: string[]): Promise<Reply<'uo:hit'>> {
  const first = hoverPoint === null;
  hoverPoint = { x, y, picked };
  const answer = new Promise<Reply<'uo:hit'>>((resolve) => hoverWaiters.push(resolve));
  if (first) {
    nextFrame(() => {
      const point = hoverPoint;
      const waiters = hoverWaiters;
      hoverPoint = null;
      hoverWaiters = [];
      const info = point ? hitAt(point.x, point.y, 'hover', point.picked) : null;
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
  },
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
  setStandalone(message.standalone === true);
  unmarkedAtStart = Array.isArray(message.unmarked) ? message.unmarked : [];
  const mark = () => {
    applyUnmarked(document, unmarkedAtStart);
    afterRender();
  };
  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', mark, { once: true });
  else mark();
}
