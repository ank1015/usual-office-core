import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test } from 'vitest';

import { crc32, readStoredZip, zipFiles } from './zip.ts';

test('crc32 matches the standard check value', () => {
  expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
});

test('a stored zip reads back, and unzip agrees', () => {
  const png = { name: 'A@2x.png', bytes: new Uint8Array([1, 2, 3]) };
  const svg = new TextEncoder().encode('<svg/>');
  const entries = [png, { name: 'Café.svg', bytes: svg }];
  expect(readStoredZip(zipFiles(entries))).toEqual(entries);
  // Info-ZIP on macOS lists UTF-8 names in its own code page: check the layout with ASCII.
  const zip = zipFiles([png, { name: 'B.svg', bytes: svg }]);
  const dir = mkdtempSync(join(tmpdir(), 'uo-zip-'));
  try {
    writeFileSync(join(dir, 'x.zip'), zip);
    let listed: string;
    try {
      listed = execFileSync('unzip', ['-Z1', join(dir, 'x.zip')], { encoding: 'utf8' });
    } catch {
      return; // no unzip on this machine
    }
    expect(listed.trim().split('\n')).toEqual(['A@2x.png', 'B.svg']);
    execFileSync('unzip', ['-q', '-d', dir, join(dir, 'x.zip')]);
    expect(readFileSync(join(dir, 'B.svg'), 'utf8')).toBe('<svg/>');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
