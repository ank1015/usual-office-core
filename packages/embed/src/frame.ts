// `UsualOffice.frame`: the same editor in an iframe of the embed's own (`frame.html`), driven over
// `postMessage`, for a page that wants nothing of the editor's in its own window.

import { assetsBase } from './assets.ts';
import type { EmbedEditor, EmbedEvents, EmbedOptions, Opened } from './options.ts';
import type { Call, FromFrame, FrameOptions, Hello, Method } from './protocol.ts';
import { backendHas, serveBackend } from './remotePort.ts';

export function frame(element: HTMLElement, options: EmbedOptions = {}): EmbedEditor {
  const src = new URL('frame.html', assetsBase(options.assetsUrl));
  const iframe = document.createElement('iframe');
  iframe.src = src.href;
  iframe.title = 'Usual Office';
  iframe.allow = 'clipboard-read; clipboard-write';
  iframe.style.cssText = '';
  iframe.style.border = '0';
  iframe.style.width = '100%';
  iframe.style.height = '100%';
  iframe.style.display = 'block';
  element.append(iframe);

  const channel = new MessageChannel();
  const port = channel.port1;
  const listeners: { [E in keyof EmbedEvents]: Set<(value: EmbedEvents[E]) => void> } = {
    change: new Set(),
    selection: new Set(),
  };
  const calls = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (e: Error) => void }
  >();
  let next = 0;
  let destroyed = false;

  const { promise: ready, resolve: opened, reject: failed } = Promise.withResolvers<Opened>();

  const { extensions: _e, onChange, onSelection, storage, assetsUrl: _a, ...rest } = options;
  // The page's own backend stays here: the frame's calls to it come over a port of their own.
  const crossing: FrameOptions = rest;
  let backendChannel: MessageChannel | undefined;
  let stopServing: (() => void) | undefined;
  if (typeof storage === 'object') {
    backendChannel = new MessageChannel();
    stopServing = serveBackend(storage.remote, backendChannel.port1);
    crossing.storage = { remote: backendHas(storage.remote) };
  } else if (storage) crossing.storage = storage;

  const hello = (event: MessageEvent<Hello>) => {
    if (event.source !== iframe.contentWindow || event.origin !== src.origin) return;
    if (event.data?.usualOffice !== 'hello') return;
    removeEventListener('message', hello);
    iframe.contentWindow?.postMessage(
      { usualOffice: 'open', options: crossing },
      src.origin,
      backendChannel ? [channel.port2, backendChannel.port2] : [channel.port2],
    );
  };
  addEventListener('message', hello);

  port.addEventListener('message', ({ data }: MessageEvent<FromFrame>) => {
    if ('opened' in data) opened(data.opened);
    else if ('failed' in data) failed(new Error(data.failed));
    else if ('event' in data) {
      if (data.event === 'change') {
        onChange?.(data.value);
        for (const listener of listeners.change) listener(data.value);
      } else {
        onSelection?.(data.value);
        for (const listener of listeners.selection) listener(data.value);
      }
    } else {
      const call = calls.get(data.id);
      calls.delete(data.id);
      if ('error' in data) call?.reject(new Error(data.error));
      else call?.resolve(data.value);
    }
  });
  port.start();

  const call = <T>(method: Method, ...args: unknown[]): Promise<T> =>
    ready.then(
      () =>
        new Promise<T>((resolve, reject) => {
          if (destroyed) throw new Error('The editor was taken out of the page.');
          const id = next++;
          calls.set(id, { resolve: resolve as (value: unknown) => void, reject });
          port.postMessage({ id, method, args } satisfies Call);
        }),
    );

  return {
    ready,
    export: (format) => call('export', format),
    run: (command) => call('run', command),
    commands: () => call('commands'),
    selection: () => call('selection'),
    focus() {
      iframe.focus();
      void call('focus').catch(() => {});
    },
    on(event, listener) {
      const set = listeners[event] as Set<typeof listener>;
      set.add(listener);
      return () => set.delete(listener);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      removeEventListener('message', hello);
      port.close();
      stopServing?.();
      iframe.remove();
      for (const { reject } of calls.values())
        reject(new Error('The editor was taken out of the page.'));
      calls.clear();
    },
  };
}
