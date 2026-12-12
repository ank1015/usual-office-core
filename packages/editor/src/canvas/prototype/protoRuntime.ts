// The frame runtime of a player's screen (CANVAS-PROTO-012): the prototype part of the frame
// runtime (CANVAS-EDIT-001), for the player's own iframes. It speaks the runtime's channel:
// `uo:ready` to the parent with the runtime's own port, then `uo:port` back on it.
//
// Player → screen: `uo:proto { on }` (answered `uo:proto-result`), `uo:proto-hotspots` (flash
// them), `uo:proto-key { reqId, key }` (answered `uo:proto-key-result { handled }`),
// `uo:proto-scan { reqId }` (answered `uo:proto-scan-result { items }`), `uo:render { html }`.
// Screen → player: `uo:proto-action { interaction, rect, press }`, `uo:proto-release`,
// `uo:proto-escape` (an Escape no script of the screen took), `uo:proto-side { direction }`.
//
// The function is put in the frame as its source text, with the parser's, so it refers to
// nothing outside itself.

import { type Interaction, interactionParser } from './interactions.ts';

type Hit = { el: Element; interaction: Interaction };

// oxlint-disable unicorn/consistent-function-scoping -- the function runs in the frame as its own
// text, so it holds its helpers.
export function protoRuntime(parser: typeof interactionParser) {
  const { parseInteractions } = parser();
  const post = MessagePort.prototype.postMessage;
  const call = Reflect.apply;
  const SELECTOR = '[data-uo-on],[data-uo-action],[data-uo-interactions]';
  let port: MessagePort | null = null;
  let on = false;
  let timers: number[] = [];
  let hovered: Element | null = null;
  let pressing = false;
  let flashTimer = 0;
  /** Comment mode (CANVAS-COMMENT-011): clicks pick a spot and no interaction fires. */
  let commenting = false;
  const live = () => on && !commenting;

  type Unmarked = { element: string; parent?: string | null; index: number };
  /** Elements the render form leaves unmarked get their ids, as the frame runtime does. */
  function mark(unmarked: unknown) {
    if (!Array.isArray(unmarked)) return;
    for (const entry of unmarked as Unmarked[]) {
      const parentEl = entry.parent
        ? document.querySelector(`[data-uo-id="${CSS.escape(entry.parent)}"]`)
        : document.documentElement;
      const el = parentEl?.children[entry.index];
      if (el && !el.hasAttribute('data-uo-id')) el.setAttribute('data-uo-id', entry.element);
    }
  }

  const send = (message: unknown) => {
    if (port) call(post, port, [message]);
  };
  const list = (el: Element) => parseInteractions((name) => el.getAttribute(name));

  function find(start: EventTarget | null, trigger: Interaction['trigger']): Hit | null {
    const node = start as Node | null;
    let el = (node && node.nodeType === 3 ? node.parentElement : node) as Element | null;
    while (el && el.nodeType === 1) {
      if (el.matches(SELECTOR))
        for (const interaction of list(el))
          if (interaction.trigger === trigger) return { el, interaction };
      el = el.parentElement;
    }
    return null;
  }

  function rectOf(el: Element) {
    const r = el.getBoundingClientRect();
    return { x: r.left, y: r.top, width: r.width, height: r.height };
  }

  const SHOWN = {
    opacityProperty: true,
    visibilityProperty: true,
    checkOpacity: true,
    checkVisibilityCSS: true,
  };
  function shown(el: Element): boolean {
    if (typeof el.checkVisibility === 'function') return el.checkVisibility(SHOWN);
    if (getComputedStyle(el).visibility !== 'visible') return false;
    for (let at: Element | null = el; at; at = at.parentElement) {
      const style = getComputedStyle(at);
      if (style.display === 'none' || style.opacity === '0') return false;
    }
    return true;
  }

  function fire(interaction: Interaction, el: Element, press = false) {
    if (interaction.action === 'scroll-to') {
      let target: Element | null = null;
      try {
        target = document.querySelector(interaction.target ?? '');
      } catch {
        target = null;
      }
      target?.scrollIntoView({
        behavior: interaction.transition === 'instant' ? 'auto' : 'smooth',
        block: 'start',
      });
      return;
    }
    if (press) pressing = true;
    send({ type: 'uo:proto-action', interaction, rect: rectOf(el), press });
  }

  function flash() {
    let sheet = document.getElementById('uo-proto-flash');
    if (!sheet) {
      sheet = document.createElement('style');
      sheet.id = 'uo-proto-flash';
      sheet.textContent =
        '@keyframes uo-proto-flash{0%{outline-color:rgba(119,25,170,.9)}100%{outline-color:rgba(119,25,170,0)}}' +
        '[data-uo-proto-flash]{outline-style:solid!important;outline-width:2px!important;outline-offset:1px!important;animation:uo-proto-flash .9s ease-out forwards!important}';
      document.head.append(sheet);
    }
    for (const el of document.querySelectorAll(SELECTOR)) {
      el.removeAttribute('data-uo-proto-flash');
      void (el as HTMLElement).offsetWidth;
      el.setAttribute('data-uo-proto-flash', '');
    }
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => {
      for (const lit of document.querySelectorAll('[data-uo-proto-flash]'))
        lit.removeAttribute('data-uo-proto-flash');
    }, 950) as unknown as number;
  }

  function keyed(key: unknown): boolean {
    for (const el of document.querySelectorAll(SELECTOR)) {
      for (const interaction of list(el)) {
        if (interaction.trigger === 'key' && interaction.key === key && shown(el)) {
          fire(interaction, el);
          return true;
        }
      }
    }
    return false;
  }

  function stopDelays() {
    for (const timer of timers) clearTimeout(timer);
    timers = [];
  }

  function startDelays() {
    for (const el of document.querySelectorAll(SELECTOR)) {
      for (const interaction of list(el)) {
        if (interaction.trigger !== 'delay') continue;
        timers.push(
          setTimeout(() => {
            if (live() && el.isConnected && shown(el)) fire(interaction, el);
          }, interaction.delay ?? 0) as unknown as number,
        );
      }
    }
  }

  function setOn(next: boolean) {
    if (next === on) return;
    on = next;
    hovered = null;
    stopDelays();
    if (live()) startDelays();
  }

  function setCommenting(next: boolean) {
    if (next === commenting) return;
    commenting = next;
    hovered = null;
    stopDelays();
    if (live()) startDelays();
  }

  /** A rect in the document's own px: where it is with the page scrolled to its top. */
  function placed(el: Element) {
    const r = rectOf(el);
    return { ...r, x: r.x + scrollX, y: r.y + scrollY };
  }

  /** The element a comment click lands on: the innermost marked one in the body. */
  function commentTarget(start: EventTarget | null): Element | null {
    const node = start as Node | null;
    const el = (node && node.nodeType === 3 ? node.parentElement : node) as Element | null;
    const marked = el?.closest?.('[data-uo-id]') ?? null;
    if (!marked || marked === document.body || !document.body.contains(marked)) return null;
    return marked;
  }

  function locate(elements: unknown) {
    if (!Array.isArray(elements)) return [];
    return (elements as string[]).map((id) => {
      const el = document.querySelector(`[data-uo-id="${CSS.escape(String(id))}"]`);
      return { id, rect: el && shown(el) ? placed(el) : null };
    });
  }

  let scrollFrame = 0;
  addEventListener(
    'scroll',
    () => {
      if (scrollFrame) return;
      scrollFrame = requestAnimationFrame(() => {
        scrollFrame = 0;
        send({ type: 'uo:proto-scroll', x: scrollX, y: scrollY });
      });
    },
    { passive: true },
  );

  const native = (target: EventTarget | null) => {
    const el = target as Element | null;
    return !!el?.closest?.('a[href],button,input,select,textarea,label,summary,[contenteditable]');
  };

  function scan() {
    const out: {
      rect: ReturnType<typeof rectOf>;
      interactions: Interaction[];
      id: string | null;
    }[] = [];
    for (const el of document.querySelectorAll(SELECTOR)) {
      const interactions = list(el);
      if (!interactions.length || !shown(el)) continue;
      const rect = rectOf(el);
      const unpointed = interactions.some((i) => i.trigger === 'key' || i.trigger === 'delay');
      if ((!rect.width || !rect.height) && !unpointed) continue;
      out.push({ rect, interactions, id: el.getAttribute('data-uo-id') });
    }
    return out;
  }

  function render(html: string) {
    try {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      document.head.replaceChildren(
        ...Array.from(doc.head.childNodes, (n) => document.importNode(n, true)),
      );
      document.body.replaceWith(document.importNode(doc.body, true));
    } catch {
      return;
    }
    hovered = null;
    stopDelays();
    if (live()) startDelays();
  }

  for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'dblclick'] as const)
    document.addEventListener(
      type,
      (event) => {
        if (!commenting) return;
        event.preventDefault();
        event.stopImmediatePropagation();
      },
      true,
    );
  addEventListener(
    'click',
    (event) => {
      if (!commenting) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const el = commentTarget(event.target);
      send({
        type: 'uo:proto-comment-click',
        x: event.clientX + scrollX,
        y: event.clientY + scrollY,
        hit: el ? { element: el.getAttribute('data-uo-id'), rect: placed(el) } : null,
      });
    },
    true,
  );
  document.addEventListener(
    'click',
    (event) => {
      if (!live()) return;
      const hit = find(event.target, 'click');
      if (hit) {
        event.preventDefault();
        fire(hit.interaction, hit.el);
      } else if (!native(event.target)) flash();
    },
    true,
  );
  document.addEventListener(
    'pointerdown',
    (event) => {
      if (!live()) return;
      const hit = find(event.target, 'press');
      if (!hit) return;
      event.preventDefault();
      fire(hit.interaction, hit.el, true);
    },
    true,
  );
  const release = () => {
    if (!on && !pressing) return;
    pressing = false;
    send({ type: 'uo:proto-release' });
  };
  document.addEventListener('pointerup', release, true);
  document.addEventListener('pointercancel', release, true);
  document.addEventListener(
    'mouseover',
    (event) => {
      if (!live()) return;
      const hit = find(event.target, 'hover');
      if (!hit) {
        hovered = null;
        return;
      }
      if (hit.el === hovered) return;
      hovered = hit.el;
      fire(hit.interaction, hit.el);
    },
    true,
  );
  document.addEventListener(
    'keydown',
    (event) => {
      if (!live() || event.repeat || event.key === 'Escape') return;
      if (keyed(event.key)) event.preventDefault();
    },
    true,
  );
  // Escape goes to the player only once the design's own scripts have had it and none
  // prevented it; a script that stops it keeps it from here too. It goes whether or not this
  // screen has heard it is on top: the player takes the focus to a screen uncovered by a closed
  // overlay before its `uo:proto { on }` arrives, and it drops what a covered screen sends.
  addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    setTimeout(() => {
      if (!event.defaultPrevented) send({ type: 'uo:proto-escape' });
    }, 0);
  });
  for (const type of ['mousedown', 'mouseup', 'auxclick'] as const) {
    addEventListener(
      type,
      (event) => {
        if (event.button !== 3 && event.button !== 4) return;
        event.preventDefault();
        if (type === 'mouseup' && on)
          send({ type: 'uo:proto-side', direction: event.button === 3 ? 'back' : 'forward' });
      },
      true,
    );
  }

  // The channel (CANVAS-EDIT-002): the runtime's own port goes with `uo:ready`, posted now, before
  // any design script; the player's first message on it is `uo:port`. Nothing comes in on the
  // window, which a design script can take over.
  const channel = new MessageChannel();
  const own = channel.port1;
  own.addEventListener('message', (message) => {
    const m = (message.data ?? {}) as Record<string, unknown>;
    if (!port) {
      if (m['type'] !== 'uo:port') return;
      port = own;
      mark(m['unmarked']);
      return;
    }
    const reqId = m['reqId'];
    if (m['type'] === 'uo:proto') {
      setOn(m['on'] === true);
      send({ type: 'uo:proto-result', reqId, result: { on } });
    } else if (m['type'] === 'uo:proto-hotspots') flash();
    else if (m['type'] === 'uo:proto-key') {
      send({
        type: 'uo:proto-key-result',
        reqId,
        result: { handled: live() && keyed(m['key']) },
      });
    } else if (m['type'] === 'uo:proto-comment') {
      setCommenting(m['on'] === true);
      send({ type: 'uo:proto-comment-result', reqId, result: { on: commenting } });
    } else if (m['type'] === 'uo:proto-locate') {
      send({ type: 'uo:proto-locate-result', reqId, result: locate(m['elements']) });
    } else if (m['type'] === 'uo:proto-scan') {
      send({ type: 'uo:proto-scan-result', reqId, result: { items: scan() } });
    } else if (m['type'] === 'uo:render' && typeof m['html'] === 'string') render(m['html']);
  });
  // Its messages wait until the document has parsed.
  const start = () => own.start();
  if (document.readyState === 'loading')
    addEventListener('DOMContentLoaded', start, { once: true, capture: true });
  else start();
  parent.postMessage({ type: 'uo:ready' }, '*', [channel.port2]);
}

// Shared by every editor on the page: the script is one for all. Inline until the editor's
// build gives its file (runtime/register.ts), which a page's strict policy allows.
let slot: string | undefined;

/** The runtime slot of a player's screen. */
export function protoRuntimeSlot(): string {
  return (slot ??= `<script data-uo-runtime>(${protoRuntime.toString()})(${interactionParser.toString()})</script>`);
}

/** Sets the player's runtime slot: its script by URL (runtime/register.ts). */
export function setProtoRuntime(script: string): void {
  slot = script;
}

export type ScannedHotspot = {
  rect: { x: number; y: number; width: number; height: number };
  interactions: Interaction[];
  id: string | null;
};
