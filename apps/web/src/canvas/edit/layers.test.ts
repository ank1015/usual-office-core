import { describe, expect, it } from 'vitest';
import {
  filterLayers,
  flatten,
  pathTo,
  rangeOf,
  rowDrop,
  fromEngine,
  toggleAll,
  type Layer,
} from './layers.ts';

function layer(id: string, label: string, children: Layer[] = [], detail = ''): Layer {
  return {
    id,
    tag: 'div',
    label,
    detail,
    kind: 'box',
    hidden: false,
    hiddenByAncestor: false,
    locked: false,
    ownLock: false,
    named: false,
    children,
  };
}

describe('CANVAS-EDIT-041 layers', () => {
  it('takes the engine layers as rows, details defaulting to empty', () => {
    const [l] = fromEngine([
      {
        id: 'e4',
        tag: 'h1',
        label: 'Hi',
        kind: 'text',
        hidden: false,
        hiddenByAncestor: false,
        locked: false,
        ownLock: false,
        named: false,
        children: [],
      },
    ]);
    expect(l).toMatchObject({ id: 'e4', label: 'Hi', kind: 'text', detail: '' });
  });

  it('filters keeping ancestors, flattens open rows, and finds ranges', () => {
    const layers = [
      layer('d', 'div', [layer('p', 'Some words', [], '#intro')], '.card'),
      layer('h', 'Hi'),
    ];
    const found = filterLayers(layers, 'words');
    expect(found.map((l) => l.id)).toEqual(['d']);
    expect(found[0]?.children.map((l) => l.id)).toEqual(['p']);
    expect(flatten(layers, new Set()).map((r) => r.layer.id)).toEqual(['d', 'h']);
    const rows = flatten(layers, new Set(['d']));
    expect(rows.map((r) => [r.layer.id, r.depth])).toEqual([
      ['d', 0],
      ['p', 1],
      ['h', 0],
    ]);
    expect(pathTo(layers, 'p')).toEqual(['d', 'p']);
    expect(rangeOf(rows, 'h', 'd')).toEqual(['d', 'p', 'h']);
  });

  it('drops beside or into rows, and toggles all', () => {
    expect(rowDrop(2, 24, true)).toBe('before');
    expect(rowDrop(12, 24, true)).toBe('into');
    expect(rowDrop(13, 24, false)).toBe('after');
    expect(toggleAll([true, true])).toBe(false);
    expect(toggleAll([true, false])).toBe(true);
  });
});
