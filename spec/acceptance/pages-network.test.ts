// The acceptance tests of spec/pages/network.md that the engine answers: the list, its undo and
// merging, and what it refuses.

import { describe, expect, test } from 'vitest';

import {
  CoreError,
  engineVersion,
  type Envelope,
  type Op,
  Workbook,
} from '../../packages/core/src/index.ts';

let count = 0;
function change(ops: Op[]): Envelope {
  count += 1;
  return {
    id: `change-${count}`,
    device: 'device',
    count,
    time: { unixMs: 1_800_000_000_000, utcOffsetMinutes: 0 },
    author: { id: 'ann', name: 'Ann' },
    engine: engineVersion(),
    ops,
  };
}

const allow = (domain: string): Op => ({ type: 'allowDomain', domain });

describe('[PAGES-NET-001] the list of sites', () => {
  test('shown by name, each subdomain wildcard after its name, kept lowercase', () => {
    using workbook = Workbook.create();
    for (const domain of ['*.example.com', 'CDN.jsdelivr.net', 'example.com', 'api.coingecko.com'])
      workbook.apply(allow(domain));
    expect(workbook.allowedDomains()).toEqual([
      'api.coingecko.com',
      'cdn.jsdelivr.net',
      'example.com',
      '*.example.com',
    ]);
  });

  test('undoing a site added leaves the sites others added since', () => {
    using workbook = Workbook.create();
    const added = workbook.applyEnvelope(change([allow('cdn.jsdelivr.net')]));
    workbook.applyEnvelope(change([allow('api.example.org')]));
    workbook.applyEnvelope({ ...change(added.reverse), undo: true });
    expect(workbook.allowedDomains()).toEqual(['api.example.org']);
  });

  test('two people adding sites at once both keep theirs', () => {
    using workbook = Workbook.create();
    const mine = allow('cdn.jsdelivr.net');
    const theirs = allow('api.example.org');
    const moved = workbook.transform(mine, theirs);
    workbook.apply(theirs);
    for (const op of moved) workbook.apply(op);
    expect(workbook.allowedDomains()).toEqual(['api.example.org', 'cdn.jsdelivr.net']);
  });

  test('kept with the workbook', () => {
    using workbook = Workbook.create();
    workbook.apply(allow('cdn.jsdelivr.net'));
    using opened = Workbook.fromJson(workbook.toJson());
    expect(opened.allowedDomains()).toEqual(['cdn.jsdelivr.net']);
  });
});

describe('[PAGES-NET-003] only public sites', () => {
  test('a site on the viewer’s own network, an address, a bare * or a port is refused', () => {
    using workbook = Workbook.create();
    for (const domain of [
      'localhost',
      'printer.local',
      'app.localhost',
      'db.internal',
      'router.lan',
      'nas.home.arpa',
      '192.168.1.10',
      '[::1]',
      '*',
      'example.com:8080',
      'example.com/path',
    ]) {
      const refused = (() => {
        try {
          workbook.apply(allow(domain));
          return undefined;
        } catch (error) {
          return error;
        }
      })();
      expect(refused, domain).toBeInstanceOf(CoreError);
      expect((refused as CoreError).code, domain).toBe('invalid_domain');
    }
    expect(workbook.allowedDomains()).toEqual([]);
  });

  test('at most 64 sites', () => {
    using workbook = Workbook.create();
    for (let n = 0; n < 64; n += 1) workbook.apply(allow(`s${n}.example.org`));
    expect(() => workbook.apply(allow('one-more.example.org'))).toThrow(/at most 64/);
  });
});
