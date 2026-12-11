// `@usual-office/core/testing`: fixtures and the engine conformance suite (docs/vision.md,
// Phases 1 and 2), for anyone who builds on the engines or binds one of their own.
//
// The fixtures are the Rust engines' own conformance fixtures (`crates/*/tests/conformance.rs`,
// kept as JSON with `UPDATE_FIXTURES=1`): the same batches the Rust suite runs natively,
// `checkEngine` runs through any TypeScript handle. It returns what failed, so it works under
// any test runner: `expect(checkEngine(fixtures.docs, open)).toEqual([])`.

import canvas from '../fixtures/conformance/canvas.json' with { type: 'json' };
import docs from '../fixtures/conformance/docs.json' with { type: 'json' };
import sheets from '../fixtures/conformance/sheets.json' with { type: 'json' };
import slides from '../fixtures/conformance/slides.json' with { type: 'json' };
import type { PartContext, Time as BookTime } from './book.ts';

/** One batch of operations, applied as one change. */
export type ConformanceBatch = {
  name: string;
  ops: unknown[];
  /** It creates IDs (or seeds random numbers) from the change's ID. */
  idsFromChange: boolean;
  /** Its result depends on the change's time. */
  readsTime: boolean;
};

/** An engine's conformance fixture. */
export type ConformanceFixture = {
  /** The part kind a change uses for the engine. */
  kind: string;
  /** The native file the batches start from; none starts from a new engine. */
  start: string | null;
  /** Asset bytes by SHA-256 ID, base64. */
  assets: Record<string, string>;
  author: PartContext['author'];
  /** Change `n` is made at `startMs + n * stepMs`. */
  time: { startMs: number; stepMs: number; utcOffsetMinutes: number };
  /** Keys that record edits (revisions, last edited by and when), left out when an undo's
   * content is compared with the content before it. */
  editMetadata: string[];
  batches: ConformanceBatch[];
  links: unknown;
};

/** The four built-in engines' fixtures. */
export const fixtures = {
  docs: docs as ConformanceFixture,
  sheets: sheets as ConformanceFixture,
  canvas: canvas as ConformanceFixture,
  slides: slides as ConformanceFixture,
};

/** What the suite needs of an engine: a change's operations in, its file out. */
export type SuiteEngine = {
  applyPart(ops: readonly unknown[], context: PartContext): { reverse: unknown[] };
  toJson(): string;
  free?(): void;
};

/** Opens an engine from its native file (none: a new one) with the fixture's asset bytes. */
export type OpenEngine = (
  json: string | undefined,
  assets: ReadonlyMap<string, Uint8Array>,
) => SuiteEngine;

/** The asset bytes of a fixture. */
export function fixtureAssets(fixture: ConformanceFixture): Map<string, Uint8Array> {
  return new Map(
    Object.entries(fixture.assets).map(([id, base64]) => [
      id,
      Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)),
    ]),
  );
}

/** A JSON value with keys in order and, unless kept, the edit metadata left out. */
function canonical(json: string, drop: ReadonlySet<string>): string {
  const walk = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(walk);
    if (value && typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value)
          .filter(([key]) => !drop.has(key))
          .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([key, v]) => [key, walk(v)]),
      );
    }
    return value;
  };
  return JSON.stringify(walk(JSON.parse(json)));
}

/**
 * Runs the fixture's batches one after another through engines `open` makes, and returns every
 * check that failed (empty when the engine conforms). For each batch:
 *
 * - it applies, and changes the content;
 * - its reverse gives back the content before (edit metadata aside), and the reverse of that
 *   gives the content after again;
 * - the file after it opens to the same file;
 * - two engines opened from the same file, applying it under the same change, end the same and
 *   give the same reverse (decision 0037).
 */
export function checkEngine(fixture: ConformanceFixture, open: OpenEngine): string[] {
  const failures: string[] = [];
  const assets = fixtureAssets(fixture);
  const all = new Set<string>();
  const content = new Set(fixture.editMetadata);
  const time = (n: number): BookTime => ({
    unixMs: fixture.time.startMs + n * fixture.time.stepMs,
    utcOffsetMinutes: fixture.time.utcOffsetMinutes,
  });
  const context = (n: number, changeId: string): PartContext => ({
    author: fixture.author,
    time: time(n),
    changeId,
    accepted: false,
  });
  const json = (engine: SuiteEngine) => engine.toJson();
  const reopen = (file: string) => {
    const engine = open(file, assets);
    try {
      return json(engine);
    } finally {
      engine.free?.();
    }
  };

  let engine: SuiteEngine;
  try {
    engine = open(fixture.start ?? undefined, assets);
  } catch (error) {
    return [`[start] open: refused: ${String(error)}`];
  }
  try {
    for (const [n, batch] of fixture.batches.entries()) {
      const at = `batch ${n} "${batch.name}"`;
      const fail = (check: string, detail = '') =>
        failures.push(`[${at}] ${check}${detail ? `: ${detail}` : ''}`);
      const before = json(engine);
      const change = `conformance-${n}`;
      let reverse: unknown[];
      try {
        reverse = engine.applyPart(batch.ops, context(2 * n, change)).reverse;
      } catch (error) {
        fail('apply', `refused: ${String(error)}`);
        break;
      }
      const after = json(engine);
      if (canonical(before, content) === canonical(after, content)) {
        fail('apply', 'the batch changes no content; a fixture batch must');
      }
      if (canonical(reopen(after), all) !== canonical(after, all)) {
        fail('the file after the batch opens to the same file');
      }

      // Two copies from the same file, the same batch under the same change, end the same.
      const one = open(before, assets);
      const two = open(before, assets);
      try {
        const r1 = one.applyPart(batch.ops, context(2 * n, change)).reverse;
        const r2 = two.applyPart(batch.ops, context(2 * n, change)).reverse;
        if (canonical(json(one), all) !== canonical(json(two), all)) {
          fail('determinism: two copies end differently');
        }
        if (JSON.stringify(r1) !== JSON.stringify(r2)) {
          fail('determinism: two copies give different reverses');
        }
      } catch (error) {
        fail('determinism', `a copy refused: ${String(error)}`);
      } finally {
        one.free?.();
        two.free?.();
      }

      // Undo, then redo, as changes of their own.
      let again: unknown[] | undefined;
      try {
        again = engine.applyPart(reverse, context(2 * n + 1, `${change}-undo`)).reverse;
      } catch (error) {
        fail('apply the reverse', `refused: ${String(error)}`);
      }
      if (again) {
        if (canonical(json(engine), content) !== canonical(before, content)) {
          fail('apply then reverse gives back the content before');
        }
        try {
          engine.applyPart(again, context(2 * n + 1, `${change}-redo`));
          if (canonical(json(engine), content) !== canonical(after, content)) {
            fail('the reverse of the reverse gives the content after the batch again');
          }
        } catch (error) {
          fail('apply the reverse of the reverse', `refused: ${String(error)}`);
        }
      }
    }
  } finally {
    engine.free?.();
  }
  return failures;
}
