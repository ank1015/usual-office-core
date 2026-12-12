// The open workbook over any backend (decision 0042): two copies of one workbook follow each
// other, each undoes its own changes, and asset bytes travel with the changes that name them.

import { expect, test } from 'vitest';

import { Document } from '@usual-office/core/docs';
import { Sheets } from '@usual-office/core/sheets';

import { memoryBackend, type MemoryBackend } from '../src/memory.ts';
import { openWorkbook, type Session, type SessionChange } from '../src/session.ts';

const ana = { id: 'u1', kind: 'person', name: 'Ana' } as const;
const ben = { id: 'u2', kind: 'person', name: 'Ben' } as const;

const BOOK = {
  id: 'w1',
  name: 'Budget',
  timezone: 'Europe/Berlin',
  tabs: [
    { id: 'd1', kind: 'document', name: 'Notes' },
    { id: 's1', kind: 'sheet', name: 'Sheet1', part: 'sheet-1' },
  ],
};

async function created(): Promise<MemoryBackend> {
  const backend = memoryBackend();
  using doc = Document.create();
  doc.apply({ type: 'setDoc', paragraphs: [{ id: 'p1', style: 'Normal', runs: [] }] });
  using grids = Sheets.create();
  grids.apply({ type: 'renameSheet', sheet: grids.sheets()[0]?.id ?? '', name: 'Sheet1' });
  const sheets = JSON.parse(grids.toJson()) as { sheets: { id: string }[] };
  const json = grids.toJson().replaceAll(sheets.sheets[0]?.id ?? '', 'sheet-1');
  await backend.create(BOOK, [
    { of: 'd1', json: doc.toJson() },
    { of: 'sheets', json },
  ]);
  return backend;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
const text = (s: Session) =>
  (s.workbook.engine<Document>('d1')?.toJson() ?? '').match(/"text":"([^"]*)"/)?.[1];
const grid = (s: Session) =>
  [0, 1].map((row) => s.workbook.engine<Sheets>('sheets')?.cell('sheet-1', row, 0)?.input);
const rows = (s: Session) =>
  [0, 1, 2].map((row) => s.workbook.engine<Sheets>('sheets')?.cell('sheet-1', row, 0)?.input);
const cell = (s: Session) => s.workbook.engine<Sheets>('sheets')?.cell('sheet-1', 0, 0)?.input;

test('a session opens every tab, edits across engines in one change, and the log accepts it', async () => {
  const backend = await created();
  await using a = await openWorkbook({ backend, id: 'w1', author: ana });
  expect(a.workbook.targets().toSorted()).toEqual(['d1', 'sheets']);
  const statuses: string[] = [];
  a.on('status', (s) => statuses.push(s));
  a.edit(
    a
      .change({ id: 'c1' })
      .document('d1', { type: 'insertText', paragraph: 'p1', at: 0, text: 'Hi' })
      .sheets({ type: 'setCell', sheet: 'sheet-1', row: 0, col: 0, input: '=1+2' }),
  );
  expect(a.status).toBe('saving');
  await a.flush();
  expect(a.status).toBe('saved');
  expect(statuses).toEqual(['saving', 'saved']);
  expect(a.revision).toBe(1);
  expect((await backend.open('w1').changesAfter(0))?.map((x) => x.change.id)).toEqual(['c1']);
});

test('two sessions follow each other, in order, and end the same', async () => {
  const backend = await created();
  await using a = await openWorkbook({ backend, id: 'w1', author: ana });
  await using b = await openWorkbook({ backend, id: 'w1', author: ben });
  const seen: SessionChange[] = [];
  b.on('change', (c) => seen.push(c));
  a.edit(a.change().document('d1', { type: 'insertText', paragraph: 'p1', at: 0, text: 'Hello' }));
  a.edit(a.change().sheets({ type: 'setCell', sheet: 'sheet-1', row: 0, col: 0, input: '7' }));
  await a.flush();
  await settle();
  expect(b.revision).toBe(2);
  expect(text(b)).toBe('Hello');
  expect(cell(b)).toBe('7');
  expect(seen.map((c) => c.own)).toEqual([false, false]);
  // A third session opened now is the same.
  await using c = await openWorkbook({ backend, id: 'w1', author: ana });
  expect([text(c), cell(c)]).toEqual([text(a), cell(a)]);
});

test("undo and redo take back and apply again the session's own changes, as changes others follow", async () => {
  const backend = await created();
  await using a = await openWorkbook({ backend, id: 'w1', author: ana });
  await using b = await openWorkbook({ backend, id: 'w1', author: ben });
  a.edit(a.change().sheets({ type: 'setCell', sheet: 'sheet-1', row: 0, col: 0, input: '1' }));
  a.edit(a.change().sheets({ type: 'setCell', sheet: 'sheet-1', row: 0, col: 0, input: '2' }));
  expect(a.undo()).toBe(true);
  expect(cell(a)).toBe('1');
  expect(a.canRedo).toBe(true);
  expect(a.redo()).toBe(true);
  expect(cell(a)).toBe('2');
  expect(a.undo() && a.undo()).toBe(true);
  expect(cell(a)).toBeUndefined();
  expect(a.undo()).toBe(false);
  await a.flush();
  await settle();
  expect(b.revision).toBe(a.revision);
  expect(cell(b)).toBeUndefined();
  // Ben's history is his own.
  expect(b.canUndo).toBe(false);
});

test('a session behind applies the others first, then its own again', async () => {
  const backend = await created();
  await using a = await openWorkbook({ backend, id: 'w1', author: ana });
  await using b = await openWorkbook({ backend, id: 'w1', author: ben });
  // Both edit before either hears of the other.
  a.edit(a.change().sheets({ type: 'setCell', sheet: 'sheet-1', row: 0, col: 0, input: 'A' }));
  b.edit(b.change().sheets({ type: 'setCell', sheet: 'sheet-1', row: 1, col: 0, input: 'B' }));
  await a.flush();
  await b.flush();
  await settle();
  await a.flush();
  await settle();
  expect(a.revision).toBe(2);
  expect(b.revision).toBe(2);
  expect(grid(a)).toEqual(['A', 'B']);
  expect(grid(b)).toEqual(grid(a));
});

test("a host's move that throws is told, and own changes are applied again unchanged", async () => {
  const backend = await created();
  const broken = new Error('move broke');
  await using a = await openWorkbook({ backend, id: 'w1', author: ana });
  await using b = await openWorkbook({
    backend,
    id: 'w1',
    author: ben,
    move: () => {
      throw broken;
    },
  });
  const failed: unknown[] = [];
  b.on('moveFailed', (error) => failed.push(error));
  a.edit(a.change().sheets({ type: 'setCell', sheet: 'sheet-1', row: 0, col: 0, input: 'A' }));
  b.edit(b.change().sheets({ type: 'setCell', sheet: 'sheet-1', row: 1, col: 0, input: 'B' }));
  await a.flush();
  await b.flush();
  await settle();
  await b.flush();
  await settle();
  expect(failed).toEqual([broken]);
  expect(grid(b)).toEqual(['A', 'B']);
  expect(grid(a)).toEqual(grid(b));
});

test("a catch-up with own changes pending waits for the host's ready; nothing else does", async () => {
  const backend = await created();
  let loaded!: () => void;
  const ready = new Promise<void>((resolve) => (loaded = resolve));
  const moved: number[] = [];
  await using a = await openWorkbook({ backend, id: 'w1', author: ana });
  await using b = await openWorkbook({
    backend,
    id: 'w1',
    author: ben,
    // b's edits wait to be committed, so others' changes come while one is pending.
    batch: { wait: 5000, max: 5000 },
    ready,
    move: (_holder, own) => {
      moved.push(own.length);
      return own.map((change) => ({ change }));
    },
  });
  // Others' changes with nothing of b's pending: b follows them, though ready is not done.
  a.edit(a.change().sheets({ type: 'setCell', sheet: 'sheet-1', row: 0, col: 0, input: 'A' }));
  await a.flush();
  await settle();
  expect(rows(b)).toEqual(['A', undefined, undefined]);

  // Others' changes while b's own edit is pending: following them waits for ready (nothing is
  // moved, a's change not applied), then moves.
  b.edit(b.change().sheets({ type: 'setCell', sheet: 'sheet-1', row: 2, col: 0, input: 'C' }));
  a.edit(a.change().sheets({ type: 'setCell', sheet: 'sheet-1', row: 1, col: 0, input: 'B' }));
  await a.flush();
  await settle();
  expect(moved).toEqual([]);
  expect(rows(b)).toEqual(['A', undefined, 'C']);
  loaded();
  await settle();
  await b.flush();
  await settle();
  expect(moved.length).toBeGreaterThan(0);
  expect(rows(b)).toEqual(['A', 'B', 'C']);
  await settle();
  expect(rows(a)).toEqual(rows(b));
});

test("a host's move reads each engine the own changes touch through the holder", async () => {
  const backend = await created();
  const read: string[] = [];
  await using a = await openWorkbook({ backend, id: 'w1', author: ana });
  await using b = await openWorkbook({
    backend,
    id: 'w1',
    author: ben,
    batch: { wait: 5000, max: 5000 },
    move: (holder, own) => {
      if (holder.document?.('d1')?.checkpointPacked?.()) read.push('document');
      if (holder.sheets?.()?.checkpointPacked?.()) read.push('sheets');
      return own.map((change) => ({ change }));
    },
  });
  b.edit(b.change().document('d1', { type: 'insertText', paragraph: 'p1', at: 0, text: 'B' }));
  a.edit(a.change().sheets({ type: 'setCell', sheet: 'sheet-1', row: 0, col: 0, input: 'A' }));
  await a.flush();
  await settle();
  expect(read).toEqual(['document', 'sheets']);
});

test('a change that does not apply throws and changes nothing', async () => {
  const backend = await created();
  await using a = await openWorkbook({ backend, id: 'w1', author: ana });
  expect(() =>
    a.edit(a.change().document('d1', { type: 'insertText', paragraph: 'nope', at: 0, text: 'x' })),
  ).toThrow();
  expect(a.canUndo).toBe(false);
  expect(a.status).toBe('saved');
});

test('the bytes of a picture a change names reach the log, and the other session', async () => {
  const backend = await created();
  await using a = await openWorkbook({ backend, id: 'w1', author: ana });
  await using b = await openWorkbook({ backend, id: 'w1', author: ben });
  const png = Uint8Array.from(
    atob(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
    ),
    (c) => c.charCodeAt(0),
  );
  const asset = a.assets.put(png);
  a.edit(
    a.change().document('d1', {
      type: 'insertText',
      paragraph: 'p1',
      at: 0,
      text: '\ufffc',
      marks: { object: { kind: 'picture', asset, format: 'png', width: 10, height: 10 } },
    }),
  );
  await a.flush();
  await settle();
  expect(await backend.open('w1').assets.has([asset])).toEqual(new Set([asset]));
  expect(b.assets.has(asset)).toBe(true);
  expect(b.workbook.engine<Document>('d1')?.toJson()).toContain(asset);
});

test('closing commits what is left and folds the engines into the log', async () => {
  const backend = await created();
  const a = await openWorkbook({ backend, id: 'w1', author: ana });
  a.edit(a.change().sheets({ type: 'setCell', sheet: 'sheet-1', row: 0, col: 0, input: '5' }));
  await a.close();
  const content = await backend.open('w1').content('sheets');
  expect(content?.revision).toBe(1);
  backend.compact('w1');
  await using b = await openWorkbook({ backend, id: 'w1', author: ben });
  expect(cell(b)).toBe('5');
});

test("a link to this workbook gives its engine's value and tells of changes; another workbook's comes from links", async () => {
  const backend = await created();
  const asked: string[] = [];
  await using a = await openWorkbook({
    backend,
    id: 'w1',
    author: ana,
    links: { get: async (ref) => (asked.push(ref.file), 'elsewhere') },
  });
  a.edit(a.change().sheets({ type: 'setCell', sheet: 'sheet-1', row: 0, col: 0, input: '41' }));
  const ref = { file: 'w1', part: 'sheet-1', at: { range: 'A1' }, shown: 'A1' };
  expect(await a.linkValue(ref)).toMatchObject({ type: 'value' });
  const seen: unknown[] = [];
  const stop = a.watchLink(ref, (v) => seen.push(v));
  a.edit(a.change().sheets({ type: 'setCell', sheet: 'sheet-1', row: 0, col: 0, input: '42' }));
  a.edit(a.change().document('d1', { type: 'insertText', paragraph: 'p1', at: 0, text: 'x' }));
  stop();
  // Told once at first and once for the new value: the document's change gives no new value.
  expect(seen).toHaveLength(2);
  expect(JSON.stringify(seen[1])).toContain('42');
  expect(await a.linkValue({ ...ref, file: 'w9' })).toBe('elsewhere');
  expect(asked).toEqual(['w9']);
  await expect(a.linkValue({ ...ref, part: 'none' })).rejects.toThrow();
});

test('presence travels over the host channel; a session sees the others, not itself', async () => {
  const backend = await created();
  const states = new Map<string, import('../src/session.ts').Presence>();
  const listeners = new Set<(peers: import('../src/session.ts').Presence[]) => void>();
  const channel = {
    publish(state: import('../src/session.ts').Presence) {
      states.set(state.author.id, state);
      for (const l of listeners) l([...states.values()]);
    },
    subscribe(l: (peers: import('../src/session.ts').Presence[]) => void) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
  await using a = await openWorkbook({ backend, id: 'w1', author: ana, presence: channel });
  await using b = await openWorkbook({ backend, id: 'w1', author: ben, presence: channel });
  const told: number[] = [];
  a.on('presence', (peers) => told.push(peers.length));
  b.presence.set({ tab: 's1' });
  a.presence.set({ tab: 'd1' });
  expect(a.presence.peers()).toEqual([{ author: ben, tab: 's1' }]);
  expect(b.presence.peers()).toEqual([{ author: ana, tab: 'd1' }]);
  expect(told.at(-1)).toBe(1);
});

test('a memory log still knows the changes it accepted after compacting them away', async () => {
  const backend = await created();
  const a = await openWorkbook({ backend, id: 'w1', author: ana });
  a.edit(
    a
      .change({ id: 'kept' })
      .sheets({ type: 'setCell', sheet: 'sheet-1', row: 0, col: 0, input: '1' }),
  );
  await a.close();
  backend.compact('w1');
  expect(await backend.open('w1').accepted?.(['kept', 'other'])).toEqual(new Set(['kept']));
});

test("a tab opened to be read and then by an editor with a wrapper is the editor's: it sees others' changes", async () => {
  const backend = await created();
  await using a = await openWorkbook({ backend, id: 'w1', author: ana, lazy: true });
  await using b = await openWorkbook({ backend, id: 'w1', author: ben });
  const read = await a.open<Document>('d1');
  const seen: unknown[] = [];
  const edited = await a.open<Document>('d1', {
    wrap: (engine) => ({
      kind: 'document',
      applyPart: (ops) => {
        seen.push(ops);
        return { reverse: engine.apply(ops as never) };
      },
      toJsonWithAssets: () => engine.toJsonWithAssets(),
      checkpointPacked: () => engine.checkpointPacked(),
    }),
  });
  expect(edited?.engine).toBe(read?.engine);
  b.edit(b.change().document('d1', { type: 'insertText', paragraph: 'p1', at: 0, text: 'Yo' }));
  await b.flush();
  await a.catchUp();
  expect(seen).toHaveLength(1);
  expect(read?.engine.toJson()).toContain('Yo');
  // The read let go: the editor still has it, wrapped.
  read?.close();
  expect(a.has('d1')).toBe(true);
  edited?.close();
  expect(a.has('d1')).toBe(false);
});

test('a burst of edits with `batch` goes in one commit, after `wait` from the last edit', async () => {
  const backend = await created();
  const commits: number[] = [];
  const open = backend.open.bind(backend);
  backend.open = (id) => {
    const log = open(id);
    const commit = log.commit.bind(log);
    log.commit = (revision, changes, notes) => {
      commits.push(changes.length);
      return commit(revision, changes, notes);
    };
    return log;
  };
  await using a = await openWorkbook({
    backend,
    id: 'w1',
    author: ana,
    batch: { wait: 20, max: 60 },
  });
  for (const [at, letter] of [...'Hello'].entries())
    a.edit(a.change().document('d1', { type: 'insertText', paragraph: 'p1', at, text: letter }), {
      undoable: false,
    });
  expect(commits).toEqual([]);
  await new Promise((resolve) => setTimeout(resolve, 40));
  await a.flush();
  expect(commits).toEqual([5]);
  expect(text(a)).toBe('Hello');
});

test('renaming the author names later changes and presence, keeps the ID, and tells the host', async () => {
  const backend = await created();
  const published: unknown[] = [];
  await using a = await openWorkbook({
    backend,
    id: 'w1',
    author: ana,
    presence: { publish: (p) => published.push(p), subscribe: () => () => undefined },
  });
  const told: string[] = [];
  a.on('author', (author) => told.push(author.name ?? ''));
  a.presence.set({ tab: 'd1' });
  a.setAuthorName('Ana Lima');
  a.setAuthorName('Ana Lima');
  expect(told).toEqual(['Ana Lima']);
  expect(a.author).toEqual({ ...ana, name: 'Ana Lima' });
  expect(published.at(-1)).toEqual({ tab: 'd1', author: { ...ana, name: 'Ana Lima' } });
  expect(a.envelope().author).toEqual({ ...ana, name: 'Ana Lima' });
});

test('a tab an own change adds opens before the change is accepted', async () => {
  const backend = await created();
  await using a = await openWorkbook({
    backend,
    id: 'w1',
    author: ana,
    lazy: true,
    batch: { wait: 1000, max: 5000 },
  });
  using blank = Document.create();
  blank.apply({ type: 'setDoc', paragraphs: [{ id: 'p1', style: 'Normal', runs: [] }] });
  a.edit(
    {
      ...a.envelope(),
      parts: [
        {
          kind: 'book',
          ops: [{ type: 'addTab', tab: { id: 'd2', kind: 'document', name: 'More' }, at: 2 }],
        },
      ],
    },
    { note: { created: [{ of: 'd2', json: blank.toJson() }] } },
  );
  expect(a.status).toBe('saving');
  const opened = await a.open<Document>('d2');
  expect(opened?.engine.toJson()).toContain('"p1"');
  expect(a.status).toBe('saved');
  opened?.close();
});
