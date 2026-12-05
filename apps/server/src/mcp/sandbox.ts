// Where an agent's script runs (decision 0027): QuickJS, in this Worker, a new one per run, with
// only what the scripts' API gives (`workbooks`, `help`, `feedback`, `console`): no network, no timers, and
// limits of time, memory and stack. The API's handles (the SDK's client, evaluated first) reach
// the Worker through one host function, `call(method, args)`, its arguments and answer JSON; the
// methods that load files (`workbooks.*`) answer with a promise, kept when the Worker has done
// the work. A script is a function's body: `await` and `return` work at its top.

import type {
  QuickJSContext,
  QuickJSDeferredPromise,
  QuickJSHandle,
  QuickJSWASMModule,
} from 'quickjs-emscripten-core';

export type Limits = {
  /** Wall clock, from the start of the run to the script's promise settled. */
  timeMs: number;
  /** QuickJS's heap. */
  memoryBytes: number;
  stackBytes: number;
  /** The script's text, in characters. */
  scriptChars: number;
  /** The result, as JSON, past which it is cut. */
  resultChars: number;
  /** What it logged, in all, past which the rest is dropped. */
  logChars: number;
};

export const LIMITS: Limits = {
  timeMs: 30_000,
  // The Worker's isolate has 128 MB in all, the engine and the workbooks a script opened among
  // it: a script may have half.
  memoryBytes: 64 * 1024 * 1024,
  // QuickJS's own stack; its frames take the Worker's native stack too, which must not run out
  // first. About 1,500 calls deep.
  stackBytes: 256 * 1024,
  scriptChars: 200_000,
  resultChars: 20_000,
  logChars: 10_000,
};

/** The Worker's side of `call`: thrown errors' messages reach the script as its Errors'. */
export type Bridge = {
  /** At once, for the handles' reads and changes. */
  call(method: string, args: unknown[]): unknown;
  /** The methods answered with a promise, and how. */
  async: ReadonlySet<string>;
  callAsync(method: string, args: unknown[]): Promise<unknown>;
};

export type Outcome = {
  logs: string[];
  /** What was cut short, saying so to the agent. */
  cut: string[];
} & (
  | { ok: true; /** Its return value as JSON, or undefined. */ result: string | undefined }
  | { ok: false; error: { message: string; line?: number } }
);

/** Script lines start this many lines into what is evaluated. */
const WRAPPED_BEFORE = 1;
const SCRIPT_FILE = 'script.js';

// Run after the SDK's client: the script's globals, from `__usual.scriptGlobals(call)`, and
// `console`. The host functions are taken off the global object, so that the script reaches the
// Worker only through the API. An error the Worker gives is thrown here, by a new Error made at
// the script's call (for an awaited call, where it was called), so that its stack says the
// script's line.
const PRELUDE = `(() => {
  const g = globalThis;
  const host = g.__host, hostAsync = g.__hostAsync, log = g.__log, asyncMethods = new Set(g.__async);
  for (const name of ['__host', '__hostAsync', '__log', '__async']) delete g[name];
  const answer = (text, site) => {
    const out = JSON.parse(text);
    if ('e' in out) {
      const error = new Error(out.e);
      if (site !== undefined) error.stack = site.stack;
      throw error;
    }
    return out.v;
  };
  const call = (method, args = []) => {
    if (asyncMethods.has(method)) {
      const site = new Error();
      return hostAsync(method, JSON.stringify(args)).then((text) => answer(text, site));
    }
    return answer(host(method, JSON.stringify(args)));
  };
  const usual = g.__usual;
  delete g.__usual;
  const made = usual.scriptGlobals(call);
  g.workbooks = made.workbooks;
  g.help = made.help;
  if (made.feedback !== undefined) g.feedback = made.feedback;
  const show = (value) => {
    if (typeof value === 'string') return value;
    if (value instanceof Error) return value.name + ': ' + value.message;
    try {
      const json = JSON.stringify(value);
      return json === undefined ? String(value) : json;
    } catch {
      return String(value);
    }
  };
  const level = (name) => (...values) => log(name, values.map(show).join(' '));
  g.console = { log: level('log'), warn: level('warn'), error: level('error') };
  return (value) => (value === undefined ? undefined : JSON.stringify(value));
})()`;

/** The line of the script an error's stack names first, counted as the agent counts them. */
function lineOf(stack: unknown, lines: number): number | undefined {
  if (typeof stack !== 'string') return undefined;
  const found = new RegExp(`${SCRIPT_FILE.replace('.', '\\.')}:(\\d+)`).exec(stack)?.[1];
  if (found === undefined) return undefined;
  const line = Number(found) - WRAPPED_BEFORE;
  return line >= 1 && line <= lines ? line : undefined;
}

class Logs {
  readonly lines: string[] = [];
  #chars = 0;
  cut = false;
  readonly most: number;

  constructor(most: number) {
    this.most = most;
  }

  add(level: string, text: string) {
    if (this.cut) return;
    const line = level === 'log' ? text : `${level}: ${text}`;
    if (this.#chars + line.length > this.most) {
      const room = this.most - this.#chars;
      if (room > 0) this.lines.push(line.slice(0, room));
      this.cut = true;
      return;
    }
    this.#chars += line.length;
    this.lines.push(line);
  }
}

/**
 * Runs `script` with the SDK's client (`clientSource`), reaching the Worker through `bridge`, in
 * a QuickJS of its own (`newQuickJS`: src/mcp/quickjs.ts in the Worker).
 */
export async function runScript(
  script: string,
  clientSource: string,
  bridge: Bridge,
  newQuickJS: () => Promise<QuickJSWASMModule>,
  limits: Limits = LIMITS,
): Promise<Outcome> {
  const logs = new Logs(limits.logChars);
  const cut: string[] = [];
  const lines = script.split('\n').length;
  const failed = (message: string, line?: number): Outcome => {
    if (logs.cut) cut.push(logsCut(limits));
    return {
      ok: false,
      error: line === undefined ? { message } : { message, line },
      logs: logs.lines,
      cut,
    };
  };
  if (script.length > limits.scriptChars) {
    return failed(
      `The script is ${script.length} characters: at most ${limits.scriptChars}. Put data in a file, or run smaller scripts.`,
    );
  }

  const deadline = Date.now() + limits.timeMs;
  let timedOut = false;
  const QuickJS = await newQuickJS();
  const runtime = QuickJS.newRuntime();
  runtime.setMemoryLimit(limits.memoryBytes);
  runtime.setMaxStackSize(limits.stackBytes);
  runtime.setInterruptHandler(() => {
    if (Date.now() > deadline) timedOut = true;
    return timedOut;
  });
  const vm = runtime.newContext();
  const deferreds = new Set<QuickJSDeferredPromise>();
  const working = new Set<Promise<void>>();

  /** Why the script stopped, when it was a limit: what to do instead. */
  const limitHit = (message: string): string | undefined => {
    if (timedOut) {
      return `The script ran for over ${limits.timeMs / 1000} seconds, and was stopped: nothing was changed. Do less in one run, or loop over less.`;
    }
    if (/out of memory/i.test(message)) {
      return `The script used over ${limits.memoryBytes / (1024 * 1024)} MB of memory, and was stopped: nothing was changed. Keep less at once: read and add up a range at a time.`;
    }
    if (/stack (size|overflow)|too much recursion/i.test(message)) {
      return `The script's calls went too deep (its stack is ${limits.stackBytes / 1024} KB), and it was stopped: nothing was changed. Recurse less: use a loop.`;
    }
    return undefined;
  };

  /** An error the script threw (or QuickJS did), as the agent is told it. */
  const thrown = (handle: QuickJSHandle): Outcome => {
    const error: unknown = vm.dump(handle);
    let message: string;
    let stack: unknown;
    if (typeof error === 'object' && error !== null && 'message' in error) {
      const { name, message: text } = error as { name?: unknown; message?: unknown };
      message = `${typeof name === 'string' ? name : 'Error'}: ${String(text)}`;
      stack = (error as { stack?: unknown }).stack;
    } else {
      message = `Uncaught ${typeof error === 'string' ? error : JSON.stringify(error)}`;
    }
    return failed(limitHit(message) ?? message, lineOf(stack, lines));
  };

  const execute = async (): Promise<Outcome> => {
    const host = (method: string, args: unknown): string => {
      try {
        const value = bridge.call(method, args as unknown[]);
        return JSON.stringify(value === undefined ? {} : { v: value });
      } catch (error) {
        return JSON.stringify({ e: error instanceof Error ? error.message : String(error) });
      }
    };
    vm.newFunction('host', (method, args) =>
      vm.newString(host(vm.getString(method), JSON.parse(vm.getString(args)))),
    ).consume((fn) => vm.setProp(vm.global, '__host', fn));

    vm.newFunction('hostAsync', (methodHandle, argsHandle) => {
      const method = vm.getString(methodHandle);
      const args = JSON.parse(vm.getString(argsHandle)) as unknown[];
      const deferred = vm.newPromise();
      deferreds.add(deferred);
      const work = bridge
        .callAsync(method, args)
        .then(
          (value) => JSON.stringify(value === undefined ? {} : { v: value }),
          (error: unknown) =>
            JSON.stringify({ e: error instanceof Error ? error.message : String(error) }),
        )
        .then((text) => {
          // The run may be over (stopped by a limit): then there is no one to tell.
          if (!vm.alive) return;
          vm.newString(text).consume((answer) => deferred.resolve(answer));
        });
      working.add(work);
      void work.finally(() => working.delete(work));
      return deferred.handle;
    }).consume((fn) => vm.setProp(vm.global, '__hostAsync', fn));

    vm.newFunction('log', (level, text) => {
      logs.add(vm.getString(level), vm.getString(text));
    }).consume((fn) => vm.setProp(vm.global, '__log', fn));

    setGlobalJson(vm, '__async', [...bridge.async]);

    const client = vm.evalCode(clientSource, 'usual.js');
    if (client.error) {
      const outcome = thrown(client.error);
      client.error.dispose();
      throw new Error(`The scripts' API did not load: ${outcome.ok ? '' : outcome.error.message}`);
    }
    client.value.dispose();
    const prelude = vm.evalCode(PRELUDE, 'prelude.js');
    if (prelude.error) {
      const outcome = thrown(prelude.error);
      prelude.error.dispose();
      throw new Error(
        `The scripts' globals were not made: ${outcome.ok ? '' : outcome.error.message}`,
      );
    }
    using toJson = prelude.value;

    const evaluated = vm.evalCode(`(async () => {\n${script}\n})()`, SCRIPT_FILE);
    if (evaluated.error) {
      const outcome = thrown(evaluated.error);
      evaluated.error.dispose();
      return outcome;
    }
    using promise = evaluated.value;

    // Its promise is kept or broken once the jobs it waits for are run, and the Worker's work it
    // awaits is done: run them, wait for that work, and again, until it is.
    for (;;) {
      const jobs = runtime.executePendingJobs();
      if (jobs.error) {
        const outcome = thrown(jobs.error);
        jobs.error.dispose();
        return outcome;
      }
      const state = vm.getPromiseState(promise);
      if (state.type === 'rejected') {
        const outcome = thrown(state.error);
        state.error.dispose();
        return outcome;
      }
      if (state.type === 'fulfilled') {
        using value = state.value;
        const json = vm.callFunction(toJson, vm.undefined, value);
        if (json.error) {
          const outcome = thrown(json.error);
          json.error.dispose();
          return failed(
            `What the script returned is not JSON (${outcome.ok ? '' : outcome.error.message}): return plain values.`,
          );
        }
        using text = json.value;
        let result = vm.typeof(text) === 'string' ? vm.getString(text) : undefined;
        if (result !== undefined && result.length > limits.resultChars) {
          cut.push(
            `result: ${result.length} characters of JSON, cut to the first ${limits.resultChars} (as a string). Return less: filter, add up or count in the script.`,
          );
          result = JSON.stringify(result.slice(0, limits.resultChars));
        }
        if (logs.cut) cut.push(logsCut(limits));
        return { ok: true, result, logs: logs.lines, cut };
      }
      if (timedOut || Date.now() > deadline) {
        timedOut = true;
        return failed(limitHit('') ?? '');
      }
      if (working.size === 0) {
        return failed(
          'The script waited for something that never comes (a promise never kept): await only what the API gives.',
        );
      }
      const left = deadline - Date.now();
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        ...working,
        new Promise((resolve) => {
          timer = setTimeout(resolve, Math.max(left, 0) + 1);
        }),
      ]);
      // Set by now (an executor runs at once); the Worker's clearTimeout takes no undefined.
      if (timer !== undefined) clearTimeout(timer);
    }
  };

  let broken = false;
  try {
    return await execute();
  } catch (error) {
    // The Worker's own stack ran out in QuickJS, before QuickJS's limit did: this instance is
    // broken, and dropped whole.
    if (!(error instanceof RangeError)) throw error;
    broken = true;
    return failed(limitHit('stack overflow') ?? error.message);
  } finally {
    if (!broken) {
      for (const deferred of deferreds) deferred.dispose();
      vm.dispose();
      runtime.dispose();
    }
  }
}

function logsCut(limits: Limits): string {
  return `logs: past ${limits.logChars} characters, the rest dropped. Log less.`;
}

function setGlobalJson(vm: QuickJSContext, name: string, value: unknown) {
  vm.unwrapResult(vm.evalCode(`(${JSON.stringify(value)})`)).consume((handle) =>
    vm.setProp(vm.global, name, handle),
  );
}
