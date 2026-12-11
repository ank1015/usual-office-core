import { Canvas } from '@usual-office/core/canvas';
import { openWorkbook, type Session } from '@usual-office/session';
import { memoryBackend } from '@usual-office/session/memory';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { CanvasBook } from './canvasBook.ts';
import { foldedAssets } from './foldTab.ts';

const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');

beforeEach(() => {
  // The book folds once the page paints.
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => setTimeout(run));
  vi.stubGlobal('cancelAnimationFrame', (id: ReturnType<typeof setTimeout>) => clearTimeout(id));
  // The local person's name (editor/comments/author.ts).
  vi.stubGlobal('localStorage', { getItem: () => null });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function workbook() {
  const backend = memoryBackend();
  using blank = Canvas.create();
  await backend.create(
    { id: 'w1', name: 'Book', timezone: 'UTC', tabs: [{ id: 't1', kind: 'canvas', name: 'C' }] },
    [{ of: 't1', json: blank.toJson({ assetData: false }) }],
  );
  const open = (name: string) =>
    openWorkbook({ backend, id: 'w1', author: { id: name, kind: 'person', name }, lazy: true });
  return { backend, open };
}

async function read<T>(session: Session, tab: string, use: (canvas: Canvas) => T): Promise<T> {
  const opened = await session.open<Canvas>(tab);
  if (!opened) throw new Error('No such tab.');
  try {
    return use(opened.engine);
  } finally {
    opened.close();
    opened.engine.free();
  }
}

test('CHANGE-LOG-006 a canvas tab commits its edits and folds them with their assets', async () => {
  const { open } = await workbook();
  const session = await open('ana');
  const book = await CanvasBook.open(session, 't1');
  if (!book) throw new Error('The canvas did not open.');
  book.session.apply([
    { type: 'addFrame', id: 'f1', page: 'p1' },
    { type: 'addAsset', id: 'a1', name: 'a.svg', mime: 'image/svg+xml', bytes: svg },
  ]);
  await book.flush();
  expect(book.status).toBe('saved');
  await book.close();
  // The session stays open: it is the host's.
  expect(session.closed).toBe(false);
  await session.close();

  // A copy opened after reads the folded content and the asset's bytes from the backend.
  const again = await open('ben');
  const seen = await read(again, 't1', (canvas) => ({
    frame: canvas.frame('f1').id,
    bytes: [...canvas.assetBytes('a1')],
  }));
  expect(seen).toEqual({ frame: 'f1', bytes: [...svg] });
  await again.close();
});

test("CHANGE-LOG-004 another copy's change reaches the open canvas", async () => {
  const { open } = await workbook();
  const ana = await open('ana');
  const ben = await open('ben');
  const mine = await CanvasBook.open(ana, 't1');
  const theirs = await CanvasBook.open(ben, 't1');
  if (!mine || !theirs) throw new Error('The canvas did not open.');
  const before = mine.session.view.generation;
  theirs.session.apply({ type: 'addFrame', id: 'f2', page: 'p1' });
  await theirs.flush();
  await ana.catchUp();
  expect(mine.session.canvas.frame('f2').id).toBe('f2');
  expect(mine.session.view.generation).toBeGreaterThan(before);
  await Promise.all([mine.close(), theirs.close()]);
  await Promise.all([ana.close(), ben.close()]);
});

test('a canvas read while its tab opens is let go before the editor takes it', async () => {
  const { open } = await workbook();
  const session = await open('ana');
  const reading = await session.open<Canvas>('t1');
  if (!reading) throw new Error('No such tab.');
  setTimeout(() => reading.close(), 20);
  const book = await CanvasBook.open(session, 't1');
  if (!book) throw new Error('The canvas did not open.');
  book.session.apply({ type: 'addFrame', id: 'f3', page: 'p1' });
  await book.flush();
  await book.close();
  await session.close();
  const again = await open('ben');
  expect(await read(again, 't1', (canvas) => canvas.frame('f3').id)).toBe('f3');
  await again.close();
});

test('CHANGE-ASSET-003 a fold gives the backend the bytes no change carried', async () => {
  const { open } = await workbook();
  const session = await open('ana');
  // An asset a pulled library or an import brought in: no change named its bytes.
  using canvas = Canvas.create();
  canvas.apply(
    { type: 'addAsset', id: 'a2', name: 'b.svg', mime: 'image/svg+xml', bytes: svg },
    { author: { id: 'ana', kind: 'person', name: 'Ana' }, at: 1 },
  );
  const known = new Map<string, string>();
  const [asset] = await foldedAssets(session, canvas, known);
  expect(asset?.id).toBe('a2');
  expect(known.get('a2')).toBe(asset?.asset);
  await session.close();
  const again = await open('ben');
  expect([...((await again.readAsset(asset?.asset ?? '')) ?? [])]).toEqual([...svg]);
  await again.close();
});
