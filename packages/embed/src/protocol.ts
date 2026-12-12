// The messages between `frame` and the page in the iframe (`frameMain.ts`). The frame says
// `hello` to its parent; the parent answers `open` with the options and a `MessagePort`, and
// everything after goes over the port, so no other window takes part. With `storage: { remote }`
// a second port carries the backend's calls (`remotePort.ts`).

import type { EmbedEvents, EmbedOptions, Opened } from './options.ts';
import type { BackendHas } from './remotePort.ts';

/** The options that cross to an iframe: no functions, no backend objects. `remote`: the
 * parent's backend, over the second port, with the optional members it has. */
export type FrameOptions = Omit<
  EmbedOptions,
  'extensions' | 'onChange' | 'onSelection' | 'storage' | 'assetsUrl'
> & {
  storage?: 'memory' | 'indexeddb' | { remote: BackendHas };
};

export type Hello = { usualOffice: 'hello' };
/** Sent with the editor's port, and the backend's when `storage` is `{ remote }`. */
export type Open = { usualOffice: 'open'; options: FrameOptions };

export type Method = 'export' | 'run' | 'commands' | 'selection' | 'focus';

/** Over the port, to the frame. */
export type Call = { id: number; method: Method; args: unknown[] };

/** Over the port, from the frame. */
export type FromFrame =
  | { opened: Opened }
  | { failed: string }
  | { id: number; value: unknown }
  | { id: number; error: string }
  | { [E in keyof EmbedEvents]: { event: E; value: EmbedEvents[E] } }[keyof EmbedEvents];
