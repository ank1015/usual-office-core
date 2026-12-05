// The sandbox scripts run in (src/mcp/sandbox.ts), in Node, with QuickJS as Node loads it and
// small limits, so that hitting them is quick; with a client that gives the script `workbooks`
// and `help` straight from the bridge. `run` through the Worker is test/mcp.test.ts.

import variant from '@jitl/quickjs-ng-wasmfile-release-sync';
import { newQuickJSWASMModuleFromVariant } from 'quickjs-emscripten-core';
import { describe, expect, test } from 'vitest';

import { type Bridge, LIMITS, type Limits, runScript } from '../src/mcp/sandbox.ts';

const client = `globalThis.__usual = {
  scriptGlobals(call) {
    return {
      workbooks: {
        list: (options) => call('workbooks.list', [options]),
        open: (id) => call('workbooks.open', [id]),
      },
      help: (topic) => call('help', [topic]),
    };
  },
};`;

const bridge: Bridge = {
  call(method, args) {
    if (method === 'help') return `help on ${String(args[0])}`;
    if (method === 'fail') throw new Error('Range has no getValues: values is a property');
    throw new Error(`no ${method}`);
  },
  async: new Set(['workbooks.list', 'workbooks.open']),
  async callAsync(method, args) {
    await Promise.resolve();
    if (method === 'workbooks.list') return [{ id: 'a', name: 'Budget' }];
    if (args[0] === 'missing') throw new Error('There is no file "missing".');
    return { id: args[0] };
  },
};

const SMALL: Limits = { ...LIMITS, timeMs: 300, memoryBytes: 8 * 1024 * 1024 };

function run(script: string, limits = SMALL, onBridge = bridge) {
  return runScript(
    script,
    client,
    onBridge,
    () => newQuickJSWASMModuleFromVariant(variant),
    limits,
  );
}

describe('a script', () => {
  test('returns JSON, awaits the bridge, and logs', async () => {
    const outcome = await run(`
      const files = await workbooks.list();
      console.log('found', files.length, { a: 1 });
      console.warn('careful');
      console.error(new TypeError('bad'));
      return { files, help: help('Range'), when: typeof Date.now() };
    `);
    expect(outcome).toEqual({
      ok: true,
      result: JSON.stringify({
        files: [{ id: 'a', name: 'Budget' }],
        help: 'help on Range',
        when: 'number',
      }),
      logs: ['found 1 {"a":1}', 'warn: careful', 'error: TypeError: bad'],
      cut: [],
    });
  });

  test('returning nothing gives no result', async () => {
    expect(await run('const x = 1;')).toMatchObject({ ok: true, result: undefined });
  });

  test('has no network, timers or host functions of its own', async () => {
    const outcome = await run(`return [typeof fetch, typeof setTimeout, typeof __host,
      typeof __hostAsync, typeof __log, typeof __usual, typeof require, typeof process];`);
    expect(outcome).toMatchObject({ ok: true });
    expect(JSON.parse((outcome as { result: string }).result)).toEqual(
      Array.from({ length: 8 }, () => 'undefined'),
    );
  });

  test("a thrown error says the script's line, and keeps the logs", async () => {
    expect(await run(`console.log('before');\n\nthrow new Error('no data');`)).toEqual({
      ok: false,
      error: { message: 'Error: no data', line: 3 },
      logs: ['before'],
      cut: [],
    });
  });

  test("an error of the API's, at once or awaited, is the script's, at its line", async () => {
    const at = { ...bridge, call: () => bridge.call('fail', []) };
    expect(await run(`const x = 1;\nhelp('x');`, SMALL, at)).toMatchObject({
      ok: false,
      error: { message: 'Error: Range has no getValues: values is a property', line: 2 },
    });
    expect(await run(`const x = 1;\n\nawait workbooks.open('missing');`)).toMatchObject({
      ok: false,
      error: { message: 'Error: There is no file "missing".', line: 3 },
    });
  });

  test("a syntax error says the script's line", async () => {
    const outcome = await run(`const a = 1;\nconst b = ;\n`);
    expect(outcome).toMatchObject({ ok: false, error: { line: 2 } });
    expect((outcome as { error: { message: string } }).error.message).toMatch(/^SyntaxError/);
  });

  test('a promise never kept is said, and the script stops', async () => {
    expect(await run('await new Promise(() => {});')).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining('never comes') },
    });
  });

  test('what is not JSON is refused', async () => {
    expect(await run('const a = {}; a.a = a; return a;')).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining('not JSON') },
    });
  });
});

describe('limits', () => {
  test('time: a loop is stopped', async () => {
    const outcome = await run('for (;;) {}');
    expect(outcome).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining('ran for over 0.3 seconds') },
    });
  });

  test('time: a loop after an await is stopped too', async () => {
    expect(await run('await workbooks.list();\nwhile (true) {}')).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining('ran for over') },
    });
  });

  test('time: waiting on the Worker past it', async () => {
    const slow: Bridge = {
      ...bridge,
      callAsync: () => new Promise((resolve) => setTimeout(resolve, 10_000)),
    };
    const started = Date.now();
    expect(await run('await workbooks.list();', SMALL, slow)).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining('ran for over') },
    });
    expect(Date.now() - started).toBeLessThan(5000);
  });

  test('memory', async () => {
    expect(
      // Time enough to reach it, however busy the machine.
      await run('const a = []; for (;;) a.push({ n: a.length, s: String(a.length) });', {
        ...SMALL,
        timeMs: 20_000,
      }),
    ).toMatchObject({ ok: false, error: { message: expect.stringContaining('MB of memory') } });
  });

  test('stack', async () => {
    expect(await run('const f = (n) => f(n + 1) + 1; f(0);')).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining('went too deep') },
    });
  });

  test('the script, the result and the logs', async () => {
    expect(await run('x'.repeat(LIMITS.scriptChars + 1))).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining('at most 200000') },
    });
    const big = await run(`for (let i = 0; i < 3000; i++) console.log('line', i);
      return Array.from({ length: 5000 }, (_, i) => i);`);
    expect(big.ok).toBe(true);
    if (!big.ok) return;
    expect(big.cut).toEqual([
      expect.stringContaining('result: 23891 characters of JSON, cut to the first 20000'),
      expect.stringContaining('logs: past 10000 characters'),
    ]);
    expect(JSON.parse(big.result ?? '')).toHaveLength(20_000);
    expect(big.logs.join('').length).toBe(10_000);
  });
});
