// The runtime's trusted line to the editor (CANVAS-EDIT-002). Everything goes over a MessagePort
// the runtime makes and hands to the editor with `uo:ready`, so a design's own script, which
// shares this window, has nothing to post a forged key or commit through: not the port (it lives
// in this module), and no synthetic event (only trusted ones are relayed). Nothing comes in on the
// window, which a design script can take over (`document.open()` drops every listener there). What the channel relies on is pinned when this module is
// evaluated, before any design script runs (CANVAS-EDIT-001 step 1).

import type {
  EventOf,
  EventType,
  PortMessage,
  RequestType,
  Reply,
  ReqId,
  RuntimeMessage,
} from '../protocol.ts';

type Getter = (this: unknown) => unknown;

export function getter(proto: object, name: string): Getter {
  const descriptor = Object.getOwnPropertyDescriptor(proto, name);
  const get = descriptor?.get as Getter | undefined;
  if (!get) throw new Error('canvas runtime: no getter ' + name);
  return get;
}

export const apply = Reflect.apply;
export const hasOwn = Object.hasOwn;
const editorWindow = window.parent;
const portSend = MessagePort.prototype.postMessage as (this: MessagePort, message: unknown) => void;
const windowPost = window.postMessage as (
  this: Window,
  message: unknown,
  target: string,
  transfer: Transferable[],
) => void;
const Channel = MessageChannel;
const readPort1 = getter(MessageChannel.prototype, 'port1');
const readPort2 = getter(MessageChannel.prototype, 'port2');
const portStart = MessagePort.prototype.start as (this: MessagePort) => void;
const addListener = EventTarget.prototype.addEventListener;
const readData = getter(MessageEvent.prototype, 'data');
const stopImmediate = Event.prototype.stopImmediatePropagation as (this: Event) => void;
const preventDefault = Event.prototype.preventDefault as (this: Event) => void;
export const readType = getter(Event.prototype, 'type');
export const readTarget = getter(Event.prototype, 'target');
export const readDefaultPrevented = getter(Event.prototype, 'defaultPrevented');
// isTrusted is an own property of each event in Chromium; where an engine puts it on the
// prototype, its getter is pinned.
const trustedGetter = Object.getOwnPropertyDescriptor(Event.prototype, 'isTrusted')?.get as
  Getter | undefined;
export const readNodeType = getter(Node.prototype, 'nodeType');
export const readEditable = getter(HTMLElement.prototype, 'isContentEditable');
export const elementMatches = Element.prototype.matches as (
  this: Element,
  selector: string,
) => boolean;

export const keyGetters = {
  key: getter(KeyboardEvent.prototype, 'key'),
  code: getter(KeyboardEvent.prototype, 'code'),
  shiftKey: getter(KeyboardEvent.prototype, 'shiftKey'),
  altKey: getter(KeyboardEvent.prototype, 'altKey'),
  ctrlKey: getter(KeyboardEvent.prototype, 'ctrlKey'),
  metaKey: getter(KeyboardEvent.prototype, 'metaKey'),
  repeat: getter(KeyboardEvent.prototype, 'repeat'),
  isComposing: getter(KeyboardEvent.prototype, 'isComposing'),
};

export function isTrusted(event: Event): boolean {
  return Boolean(trustedGetter ? apply(trustedGetter, event, []) : event.isTrusted);
}

export function prevent(event: Event): void {
  apply(preventDefault, event, []);
}

/** Stops an event before any listener a design added. */
export function stop(event: Event): void {
  apply(stopImmediate, event, []);
}

/** The port, once the editor's `uo:port` came on it. */
let port: MessagePort | null = null;
let onPort: ((message: PortMessage) => void) | null = null;
let onMessage: ((data: unknown) => void) | null = null;
/** Work that sends what is pending before the document goes (the text typed last). */
const goneHooks: (() => void)[] = [];

export function connected(): boolean {
  return port !== null;
}

/** Sends an event to the editor. Nothing goes before the port arrives. */
export function emit<K extends EventType>(message: EventOf<K>): void {
  if (port) apply(portSend, port, [message]);
}

/** Answers a request. */
export function reply<K extends RequestType>(type: K, reqId: ReqId, result: Reply<K>): void {
  if (!port) return;
  const message = { type: `${type}-result`, reqId, result } as RuntimeMessage;
  apply(portSend, port, [message]);
}

/** Adds work done when the document goes, before `uo:unload`. */
export function beforeGone(hook: () => void): void {
  goneHooks.push(hook);
}

const afterHooks: (() => void)[] = [];

/** Runs `hook` after each message from the editor is handled (its synchronous part). */
export function afterMessage(hook: () => void): void {
  afterHooks.push(hook);
}

// Messages on the port wait until the document has parsed: the port starts then, by a listener
// added before any design script, on the window and in the capture phase, so none can stop it.
let parsed = document.readyState !== 'loading';
let held: (() => void) | null = null;

function onParsed(event: Event): void {
  if (parsed || !isTrusted(event)) return;
  parsed = true;
  const go = held;
  held = null;
  go?.();
}

/**
 * Starts the channel: the runtime's own port goes to the editor with `uo:ready`, posted now, as
 * the document's first script, so it comes before anything a design script posts; the editor
 * takes one per load. The first message back is `uo:port`; the rest go to `message`.
 */
export function listen(
  started: (message: PortMessage) => void,
  message: (data: unknown) => void,
): void {
  onPort = started;
  onMessage = message;
  if (!parsed) apply(addListener, window, ['DOMContentLoaded', onParsed, true]);
  // The document goes (a navigation): what is pending is sent, and the editor drops this
  // connection and loads the frame again.
  apply(addListener, window, ['pagehide', gone, true]);
  const channel = new Channel();
  const own = apply(readPort1, channel, []) as MessagePort;
  const theirs = apply(readPort2, channel, []) as MessagePort;
  const begin = () => {
    apply(addListener, own, ['message', (event: Event) => received(own, event)]);
    apply(portStart, own, []);
  };
  if (parsed) begin();
  else held = begin;
  apply(windowPost, editorWindow, [{ type: 'uo:ready' }, '*', [theirs]]);
}

function gone(event: Event): void {
  if (!isTrusted(event) || !port) return;
  for (const hook of goneHooks) {
    try {
      hook();
    } catch {
      // The rest still go.
    }
  }
  apply(portSend, port, [{ type: 'uo:unload' }]);
}

function received(own: MessagePort, event: Event): void {
  const data = apply(readData, event, []) as { type?: unknown } | null;
  if (port) {
    try {
      onMessage?.(data);
    } finally {
      for (const hook of afterHooks) hook();
    }
    return;
  }
  if (typeof data !== 'object' || data === null || !hasOwn(data, 'type') || data.type !== 'uo:port')
    return;
  port = own;
  onPort?.(data as PortMessage);
}
