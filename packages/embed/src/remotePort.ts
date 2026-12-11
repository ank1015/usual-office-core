// A page's `RemoteBackend` across a `MessagePort`, for `frame` (contracts/embed.md): the page
// keeps its backend and serves it (`serveBackend`); the frame's editor keeps workbooks in a
// backend that sends each call over the port and gives back its answer (`backendOverPort`).
// Every value that crosses is cloned: changes, books, contents, bytes. Errors cross as their
// name and message, and a listener (`follow`, `watch`) as a subscription the page tells of.

import type { Backend, RemoteBackend, Upstream } from '@usual-office/core/backend';

/** A backend's optional members a page's backend may have. */
const BACKEND_OPTIONAL = ['opened', 'watch', 'size'] as const;
/** A log's optional members a page's log may have. */
const LOG_OPTIONAL = ['accepted', 'fold', 'foldCheckpoints', 'versions', 'saveVersion'] as const;

/** What a page's backend has of the optional members, sent with `open`. */
export type BackendHas = (typeof BACKEND_OPTIONAL)[number][];

/**
 * To the page. `call` is a backend's (`list`, `create`, `delete`, `opened`, `size`, `watch`) or,
 * with `log`, a log's: `log` opens the backend's log of the workbook `args[0]` under that
 * number and answers the optional members it has; then `open`, `content`, `commit`,
 * `changesAfter`, `snapshot`, `seed`, `assets.put`, `assets.get`, `assets.has`, an optional
 * member, `follow` and `dispose`. `follow` and `watch` start telling of `subscription`; `stop`
 * (no `id`, no answer) stops it.
 */
export type BackendCall =
  | { id: number; call: string; log?: number; subscription?: number; args?: unknown[] }
  | { call: 'stop'; subscription: number };

/** From the page: an answer to call `id`, its error, or what a subscription is told. */
export type BackendAnswer =
  | { id: number; value: unknown }
  | { id: number; error: { name: string; message: string } }
  | { subscription: number; value: unknown };

/** The optional members `backend` has, for `backendOverPort`. */
export function backendHas(backend: Backend): BackendHas {
  return BACKEND_OPTIONAL.filter((name) => typeof backend[name] === 'function');
}

type Method = (...args: unknown[]) => unknown;
const methodOf = (target: object, name: string): Method | undefined => {
  const member = (target as Record<string, unknown>)[name];
  return typeof member === 'function' ? (member.bind(target) as Method) : undefined;
};

/** Answers `port`'s calls with `backend`'s; answers how to stop, which disposes the logs it
 * opened and stops what it follows. */
export function serveBackend(backend: RemoteBackend, port: MessagePort): () => void {
  const logs = new Map<number, Upstream>();
  const subscriptions = new Map<number, () => void>();
  let stopped = false;
  const send = (answer: BackendAnswer) => {
    if (!stopped) port.postMessage(answer);
  };

  const run = async ({
    call,
    log: number,
    subscription,
    args = [],
  }: Extract<BackendCall, { id: number }>): Promise<unknown> => {
    if (number === undefined) {
      if (call === 'watch' && subscription !== undefined) {
        const stop = backend.watch?.(() => send({ subscription, value: undefined }));
        if (stop) subscriptions.set(subscription, stop);
        return undefined;
      }
      if (!['list', 'create', 'delete', 'opened', 'size'].includes(call))
        throw new Error(`A backend has no ${call}.`);
      return methodOf(backend, call)?.(...args);
    }
    if (call === 'log') {
      const log = backend.open(String(args[0]));
      logs.set(number, log);
      return LOG_OPTIONAL.filter((name) => typeof log[name] === 'function');
    }
    const log = logs.get(number);
    if (!log) throw new Error('That workbook was closed.');
    if (call === 'dispose') {
      logs.delete(number);
      return log[Symbol.asyncDispose]();
    }
    if (call === 'follow' && subscription !== undefined) {
      subscriptions.set(
        subscription,
        log.follow((accepted) => send({ subscription, value: accepted })),
      );
      return undefined;
    }
    const [target, name] = call.startsWith('assets.')
      ? [log.assets, call.slice('assets.'.length)]
      : [log, call];
    const known = [
      'open',
      'content',
      'commit',
      'changesAfter',
      'snapshot',
      'seed',
      'put',
      'get',
      'has',
    ];
    const method =
      known.includes(name) || (LOG_OPTIONAL as readonly string[]).includes(name)
        ? methodOf(target, name)
        : undefined;
    if (!method) throw new Error(`The workbook's log has no ${call}.`);
    return method(...args);
  };

  const listen = ({ data }: MessageEvent<BackendCall>) => {
    if (!('id' in data)) {
      subscriptions.get(data.subscription)?.();
      subscriptions.delete(data.subscription);
      return;
    }
    run(data).then(
      (value) => send({ id: data.id, value }),
      (error: unknown) =>
        send({
          id: data.id,
          error:
            error instanceof Error
              ? { name: error.name, message: error.message }
              : { name: 'Error', message: String(error) },
        }),
    );
  };
  port.addEventListener('message', listen);
  port.start();
  return () => {
    if (stopped) return;
    stopped = true;
    port.removeEventListener('message', listen);
    port.close();
    for (const stop of subscriptions.values()) stop();
    subscriptions.clear();
    for (const log of logs.values())
      void Promise.resolve(log[Symbol.asyncDispose]()).catch(() => undefined);
    logs.clear();
  };
}

/** A backend whose every call is `port`'s page's backend's (`serveBackend`), with the optional
 * members it `has`. A log's optional members are there once the page has said which its log
 * has: after its first call answers. */
export function backendOverPort(port: MessagePort, has: BackendHas): RemoteBackend {
  const calls = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (e: Error) => void }
  >();
  const listeners = new Map<number, (value: unknown) => void>();
  let next = 0;

  port.addEventListener('message', ({ data }: MessageEvent<BackendAnswer>) => {
    if ('subscription' in data) {
      listeners.get(data.subscription)?.(data.value);
      return;
    }
    const call = calls.get(data.id);
    calls.delete(data.id);
    if (!call) return;
    if ('error' in data)
      call.reject(Object.assign(new Error(data.error.message), { name: data.error.name }));
    else call.resolve(data.value);
  });
  port.start();

  type Sent = Omit<Extract<BackendCall, { id: number }>, 'id'>;
  const ask = <T>(message: Sent): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const id = next++;
      calls.set(id, { resolve: resolve as (value: unknown) => void, reject });
      port.postMessage({ ...message, id } satisfies BackendCall);
    });
  const subscribe = (message: Sent, listener: (value: unknown) => void) => {
    const subscription = next++;
    listeners.set(subscription, listener);
    void ask({ ...message, subscription }).catch(() => listeners.delete(subscription));
    return () => {
      if (!listeners.delete(subscription)) return;
      port.postMessage({ call: 'stop', subscription } satisfies BackendCall);
    };
  };

  const open = (id: string): Upstream => {
    const log = next++;
    let optional = new Set<string>();
    const opened = ask<string[]>({ call: 'log', log, args: [id] }).then((names) => {
      optional = new Set(names);
    });
    const call = <T>(name: string, ...args: unknown[]) =>
      opened.then(() => ask<T>({ call: name, log, args }));
    const upstream: Upstream = {
      id,
      open: () => call('open'),
      content: (of) => call('content', of),
      commit: (revision, changes, notes) => call('commit', revision, changes, notes),
      changesAfter: (revision) => call('changesAfter', revision),
      snapshot: () => call('snapshot'),
      seed: (snapshot) => call('seed', snapshot),
      follow: (listener) =>
        subscribe({ call: 'follow', log }, (value) =>
          listener(value as Parameters<typeof listener>[0]),
        ),
      assets: {
        put: (bytes) => call('assets.put', bytes),
        get: (asset) => call('assets.get', asset),
        has: (ids) => call('assets.has', [...ids]),
      },
      [Symbol.asyncDispose]: () => opened.then(() => ask<void>({ call: 'dispose', log })),
    };
    // Each optional member is the page's log's, once the page has said it has it.
    for (const name of LOG_OPTIONAL)
      Object.defineProperty(upstream, name, {
        enumerable: true,
        get: () => (optional.has(name) ? (...args: unknown[]) => call(name, ...args) : undefined),
      });
    return upstream;
  };

  const backend: RemoteBackend = {
    list: () => ask({ call: 'list', args: [] }),
    create: (book, contents) => ask({ call: 'create', args: [book, contents] }),
    delete: (id) => ask({ call: 'delete', args: [id] }),
    open,
  };
  if (has.includes('opened'))
    backend.opened = (id, tab) =>
      ask({ call: 'opened', args: tab === undefined ? [id] : [id, tab] });
  if (has.includes('size')) backend.size = (id) => ask({ call: 'size', args: [id] });
  if (has.includes('watch'))
    backend.watch = (listener) => subscribe({ call: 'watch' }, () => listener());
  return backend;
}
