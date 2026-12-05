// The protocol's transport (packages/core/src/protocol.ts) over a WebSocket to a file's room on
// the server (`/api/files/<id>/socket`, apps/server/src/files/routes.ts). It keeps the connection
// up: closed, it opens again after a wait that doubles each time (with jitter, so that devices
// cut off at once do not all come back at once), at once when the browser is back online, and
// never after `close()` or after the server closed it for good (`denied`, then code 4003).

import type { ClientMessage, ServerMessage, Transport } from '@usual-office/core/protocol';

/** The server's close code after `denied`: trying again would be denied again. */
export const DENIED_CLOSE = 4003;
/** The first wait before opening again, and the longest. */
export const FIRST_WAIT_MS = 500;
export const LONGEST_WAIT_MS = 30_000;

/** What of a WebSocket this uses, so that tests can give a stand-in. */
export interface SocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: 'open', listener: () => void): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
  addEventListener(type: 'close', listener: (event: { code: number }) => void): void;
}

export type SocketTransportOptions = {
  /** Makes the socket: `new WebSocket(url)` unless given. */
  connect?: (url: string) => SocketLike;
  /** Where the page is, for the socket's address: `location` unless given. */
  location?: { protocol: string; host: string };
  /** A number in [0, 1), for the jitter: `Math.random` unless given. */
  random?: () => number;
  /** Where `online` is heard: `globalThis` unless given. */
  events?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
  /** Told why the server closed it (its close code), as the protocol's status does not say. */
  closed?: (code: number) => void;
};

const OPEN = 1;

/** The address of a file's room, on this page's server. */
export function socketUrl(fileId: string, location: { protocol: string; host: string }): string {
  const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${scheme}//${location.host}/api/files/${encodeURIComponent(fileId)}/socket`;
}

export function socketTransport(fileId: string, options: SocketTransportOptions = {}): Transport {
  const connect = options.connect ?? ((url: string) => new WebSocket(url) as SocketLike);
  const url = socketUrl(fileId, options.location ?? globalThis.location);
  const random = options.random ?? Math.random;
  const events = options.events ?? globalThis;
  const messageListeners = new Set<(message: ServerMessage) => void>();
  const statusListeners = new Set<(status: 'open' | 'closed') => void>();

  let socket: SocketLike | undefined;
  let stopped = false;
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function status(next: 'open' | 'closed') {
    for (const listener of statusListeners) listener(next);
  }

  function open() {
    timer = undefined;
    if (stopped) return;
    const current = connect(url);
    socket = current;
    current.addEventListener('open', () => {
      if (socket !== current) return;
      failures = 0;
      status('open');
    });
    current.addEventListener('message', (event) => {
      if (socket !== current || typeof event.data !== 'string') return;
      let message: ServerMessage;
      try {
        message = JSON.parse(event.data) as ServerMessage;
      } catch {
        // Not the protocol's: the server sends only JSON, so it is not from it.
        return;
      }
      for (const listener of messageListeners) listener(message);
    });
    current.addEventListener('close', (event) => {
      if (socket !== current) return;
      socket = undefined;
      options.closed?.(event.code);
      status('closed');
      if (event.code === DENIED_CLOSE) {
        stopped = true;
        events.removeEventListener('online', online);
      }
      if (!stopped) later();
    });
  }

  function later() {
    const wait = Math.min(LONGEST_WAIT_MS, FIRST_WAIT_MS * 2 ** failures);
    failures++;
    // Between half the wait and all of it.
    timer = setTimeout(open, wait / 2 + (random() * wait) / 2);
  }

  // Back online, waiting longer is for nothing.
  function online() {
    if (stopped || socket !== undefined || timer === undefined) return;
    clearTimeout(timer);
    failures = 0;
    open();
  }
  events.addEventListener('online', online);

  open();

  return {
    send(message: ClientMessage) {
      // Not open, it is dropped: on every open the sync client says `hello` again and sends
      // what is still pending, so nothing is lost by not queueing it here.
      if (socket?.readyState === OPEN) socket.send(JSON.stringify(message));
    },
    onMessage(listener) {
      messageListeners.add(listener);
      return () => messageListeners.delete(listener);
    },
    onStatus(listener) {
      statusListeners.add(listener);
      return () => statusListeners.delete(listener);
    },
    close() {
      if (stopped && socket === undefined) return;
      stopped = true;
      events.removeEventListener('online', online);
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      const current = socket;
      socket = undefined;
      if (current !== undefined) {
        current.close(1000, 'Closed');
        status('closed');
      }
    },
  };
}
