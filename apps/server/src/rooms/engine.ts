// The engine in the Worker: the same wasm build as the browser's (packages/core), imported as a
// compiled module (wrangler bundles a `.wasm` import as one) and loaded once per isolate, the
// first time a room needs it.

import { engineVersion, loadCoreSync } from '@usual-office/core';

import wasm from '../../../../packages/core/wasm/usual_wasm_bg.wasm';

let loaded = false;

export function loadEngine(): void {
  if (loaded) return;
  loadCoreSync(wasm);
  loaded = true;
}

/**
 * The oldest engine whose devices a room accepts: one older is answered `update`. Raised when
 * an engine is released whose changes an older one would work out differently, so that every
 * copy of a workbook stays the same.
 */
export const OLDEST_ENGINE = '0.1.0';

function partsOf(version: string): number[] {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  return match === null ? [-1, -1, -1] : match.slice(1).map(Number);
}

/** Compares two versions (`major.minor.patch`); a version that is not one sorts first. */
export function compareVersions(a: string, b: string): number {
  const [x, y] = [partsOf(a), partsOf(b)];
  for (let i = 0; i < 3; i++) {
    const difference = (x[i] ?? 0) - (y[i] ?? 0);
    if (difference !== 0) return Math.sign(difference);
  }
  return 0;
}

/** The engine this Worker runs. */
export function serverEngine(): string {
  loadEngine();
  return engineVersion();
}
