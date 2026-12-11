// CHANGE-BACKEND-003: a workbook whose local log follows a log elsewhere. The other log is a
// stand-in kept by the test, shared by two browser contexts, each a device with its own
// storage: what one device commits there, the other opens and follows.
import { type BrowserContext, expect, type Page, test } from '@playwright/test';

import { newDocument, paragraphs, text } from './doc-fixtures.ts';

type Accepted = { revision: number; change: { id: string; parts: unknown[] } };
type Snapshot = {
  revision: number;
  book: unknown;
  bookRevision: number;
  contents: { of: string; json: string; revision: number }[];
  changes: Accepted[];
};

/** The log elsewhere: it accepts a commit only on top of its latest revision. */
class Room {
  seeded: Snapshot | undefined;
  log: Accepted[] = [];
  assets = new Map<string, number[]>();
  pages = new Set<Page>();

  get revision() {
    return this.log.at(-1)?.revision ?? this.seeded?.revision ?? 0;
  }

  after(revision: number) {
    if (!this.seeded || revision > this.revision) return undefined;
    const from = Math.min(this.seeded.revision, ...this.seeded.changes.map((c) => c.revision));
    if (revision + 1 < from) return undefined;
    return [...this.seeded.changes, ...this.log].filter((a) => a.revision > revision);
  }

  call(method: string, args: unknown[]): unknown {
    switch (method) {
      case 'snapshot': {
        if (!this.seeded) return undefined;
        return { ...this.seeded, revision: this.revision, changes: this.after(0) ?? [] };
      }
      case 'seed':
        if (this.seeded) return false;
        this.seeded = args[0] as Snapshot;
        return true;
      case 'changesAfter':
        return this.after(args[0] as number);
      case 'commit': {
        const [revision, changes, notes] = args as [number, Accepted['change'][], unknown[]];
        if (revision !== this.revision) return { behind: this.after(revision) };
        const first = revision + 1;
        const accepted = changes.map((change, i) => {
          const note = notes[i] as { created?: unknown[]; history?: unknown[] } | undefined;
          return {
            revision: first + i,
            change,
            ...(note?.created?.length && { created: note.created }),
            ...(note?.history?.length && { history: note.history }),
          };
        });
        this.log.push(...accepted);
        // Every device is told, the committing one included.
        for (const page of this.pages)
          void page
            .evaluate(
              (a) => (globalThis as { roomTold?: (a: unknown) => void }).roomTold?.(a),
              accepted,
            )
            .catch(() => undefined);
        return { accepted: first };
      }
      case 'has':
        return (args[0] as string[]).filter((a) => this.assets.has(a));
      case 'put':
        this.assets.set(args[0] as string, args[1] as number[]);
        return undefined;
      case 'get':
        return this.assets.get(args[0] as string);
      default:
        throw new Error(method);
    }
  }
}

/** A device: a browser context whose pages follow the room. */
async function device(context: BrowserContext, room: Room) {
  await context.exposeFunction('roomCall', (method: string, args: unknown[]) =>
    structuredClone(room.call(method, args)),
  );
  await context.addInitScript(() => {
    type Call = (method: string, args: unknown[]) => Promise<unknown>;
    const call = (globalThis as unknown as { roomCall: Call }).roomCall;
    const listeners = new Set<(a: unknown) => void>();
    (globalThis as { roomTold?: (a: unknown[]) => void }).roomTold = (accepted) => {
      // Changes that come together are told together (CHANGE-LOG-004).
      for (const l of listeners) l(accepted);
    };
    (globalThis as { usualOfficePlugins?: unknown }).usualOfficePlugins = {
      upstream: () => ({
        snapshot: () => call('snapshot', []),
        seed: (s: unknown) => call('seed', [s]),
        commit: (r: number, c: unknown, n: unknown) => call('commit', [r, c, n]),
        changesAfter: (r: number) => call('changesAfter', [r]),
        follow(listener: (a: unknown) => void) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        assets: {
          has: async (ids: string[]) => new Set((await call('has', [ids])) as string[]),
          put: (a: string, bytes: Uint8Array) => call('put', [a, [...bytes]]),
          get: async (a: string) => {
            const bytes = (await call('get', [a])) as number[] | undefined;
            return bytes && new Uint8Array(bytes);
          },
        },
        close() {},
      }),
    };
  });
  const page = await context.newPage();
  room.pages.add(page);
  return page;
}

const saved = (page: Page) =>
  expect(page.getByRole('status').first()).toHaveText('Saved to this device');

// Phase 3 moves the log a workbook follows from `globalThis.usualOfficePlugins` into the
// session's options; this moves to the session's own tests with `withLocalCache`.
test.fixme('[CHANGE-BACKEND-003] a workbook follows a log elsewhere: a new device opens it, and each follows the other', async ({
  browser,
}) => {
  const room = new Room();
  const a = await device(await browser.newContext(), room);
  // A workbook made on this device starts the room's log when it opens.
  await newDocument(a);
  await a.keyboard.insertText('Hello');
  await saved(a);
  await expect.poll(() => room.log.length).toBeGreaterThan(0);
  expect(room.seeded).toBeDefined();

  // Another device has none of it: it opens the workbook from the room.
  const b = await device(await browser.newContext(), room);
  await b.goto(a.url());
  await expect(paragraphs(b)).toHaveText(['Hello']);

  // Each follows what the other commits.
  await text(b).getByText('Hello', { exact: true }).click();
  await b.keyboard.press('End');
  await b.keyboard.insertText(' world');
  await expect(paragraphs(a)).toHaveText(['Hello world']);
  await text(a).getByText('Hello world', { exact: true }).click();
  await a.keyboard.press('End');
  await a.keyboard.press('Enter');
  await a.keyboard.insertText('Second');
  await expect(paragraphs(b)).toHaveText(['Hello world', 'Second']);
  await saved(b);

  // Opened again, each device's copy is the room's.
  for (const page of [a, b]) {
    await page.reload();
    await expect(paragraphs(page)).toHaveText(['Hello world', 'Second']);
  }
});
