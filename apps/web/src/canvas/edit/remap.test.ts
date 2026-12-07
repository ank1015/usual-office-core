import { describe, expect, it } from 'vitest';
import { remapAction, remapTargets } from './remap.ts';

const map = new Map([
  ['f1', 'f9'],
  ['f2', 'f8'],
]);

describe('remapTargets', () => {
  it('rewrites frame actions in both forms and keeps other targets', () => {
    const json = JSON.stringify([
      { id: 'i1', on: 'click', action: 'overlay:f2' },
      { id: 'i2', on: 'click', action: 'navigate:f5' },
      { id: 'i3', on: 'click', action: 'scroll-to:#f1' },
    ]).replace(/"/g, '&quot;');
    const html = `<a data-uo-action="navigate:f1">A</a><b data-uo-action='swap-overlay: f2'></b><i data-uo-action="navigate:f3"></i><u data-uo-interactions="${json}"></u>`;
    const out = remapTargets(html, map);
    expect(out).toContain('data-uo-action="navigate:f9"');
    expect(out).toContain("data-uo-action='swap-overlay: f8'");
    expect(out).toContain('data-uo-action="navigate:f3"');
    expect(out).toContain('&quot;action&quot;:&quot;overlay:f8&quot;');
    expect(out).toContain('&quot;action&quot;:&quot;navigate:f5&quot;');
    expect(out).toContain('scroll-to:#f1');
  });

  it('leaves non-frame actions alone', () => {
    expect(remapAction('scroll-to:f1', map)).toBeUndefined();
    expect(remapAction('navigate:f1', map)).toBe('navigate:f9');
    const html = '<p>navigate:f1</p>';
    expect(remapTargets(html, map)).toBe(html);
  });
});
