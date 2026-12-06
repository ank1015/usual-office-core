// The runtime's trusted line to the editor (CANVAS-EDIT-002). Everything goes over a MessagePort
// the editor hands over once, so a design's own script, which shares this window, has nothing to
// post a forged key or commit through: not the port (it lives in this module), and no synthetic
// event (only trusted ones are relayed). What the channel relies on is pinned when this module is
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
const windowPost = window.postMessage as (this: Window, message: unknown, target: string) => void;
const portStart = MessagePort.prototype.start as (this: MessagePort) => void;
const addListener = EventTarget.prototype.addEventListener;
const readSource = getter(MessageEvent.prototype, 'source');
const readData = getter(MessageEvent.prototype, 'data');
const readPorts = getter(MessageEvent.prototype, 'ports');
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

let port: MessagePort | null = null;
let onPort: ((message: PortMessage) => void) | null = null;
let onMessage: ((data: unknown) => void) | null = null;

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

/** Tells the editor the runtime runs: the one message that goes to the window. */
export function postReady(): void {
  apply(windowPost, editorWindow, [{ type: 'uo:ready' }, '*']);
}

/**
 * Listens for the editor's `uo:port` on the window, before any design listener, and adopts the
 * first port. Every later window message is left to the design.
 */
export function listen(
  started: (message: PortMessage) => void,
  message: (data: unknown) => void,
): void {
  onPort = started;
  onMessage = message;
  apply(addListener, window, ['message', adopt, true]);
}

function adopt(event: Event): void {
  if (port || !isTrusted(event)) return;
  if (apply(readSource, event, []) !== editorWindow) return;
  const data = apply(readData, event, []) as { type?: unknown } | null;
  if (typeof data !== 'object' || data === null || !hasOwn(data, 'type') || data.type !== 'uo:port')
    return;
  // No design listener sees the port.
  stop(event);
  const given = (apply(readPorts, event, []) as readonly MessagePort[])[0];
  if (!given) return;
  port = given;
  apply(addListener, given, ['message', received]);
  apply(portStart, given, []);
  onPort?.(data as PortMessage);
}

function received(event: Event): void {
  onMessage?.(apply(readData, event, []));
}
