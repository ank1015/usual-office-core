import { describe, expect, it } from 'vitest';
import {
  buildLayers,
  clip,
  filterLayers,
  flatten,
  pathTo,
  rangeOf,
  rowDrop,
  toggleAll,
  type TreeItem,
} from './layers.ts';

function item(
  id: string,
  tag: string,
  parent?: string,
  namespace: TreeItem['namespace'] = 'html',
): TreeItem {
  return {
    id,
    tag,
    namespace,
    parent,
    name: undefined,
    locked: false,
    ownLock: false,
    hidden: false,
    hiddenByAncestor: false,
  };
}

const text: Record<string, string> = { h: 'Hi', p: 'Some words', s: 'x' };
const attrs: Record<string, { name: string; value: string }[]> = {
  d: [{ name: 'class', value: 'card big' }],
  p: [{ name: 'id', value: 'intro' }],
};
const reads = {
  attributes: (id: string) => attrs[id] ?? [],
  ownText: (id: string) => text[id] ?? '',
};

describe('CANVAS-EDIT-041 layers', () => {
  it('lists <h1>Hi</h1> as one text layer and leaves out the script', () => {
    const layers = buildLayers(
      [
        item('html', 'html'),
        item('b', 'body', 'html'),
        item('h', 'h1', 'b'),
        item('s', 'script', 'b'),
      ],
      reads,
    );
    expect(layers).toHaveLength(1);
    expect(layers[0]).toMatchObject({ label: 'Hi', kind: 'text', detail: '' });
  });

  it('labels boxes by tag with class or id details, and keeps svg children out', () => {
    const items = [
      item('b', 'body'),
      item('d', 'div', 'b'),
      item('p', 'p', 'd'),
      item('g', 'svg', 'd', 'svg'),
      item('c', 'circle', 'g', 'svg'),
      item('i', 'img', 'd'),
    ];
    const [div] = buildLayers(items, reads);
    expect(div).toMatchObject({ label: 'div', detail: '.card', kind: 'box' });
    expect(div?.children.map((l) => [l.label, l.detail, l.kind])).toEqual([
      ['Some words', '#intro', 'text'],
      ['svg', '', 'svg'],
      ['img', '', 'image'],
    ]);
    expect(div?.children[1]?.children).toEqual([]);
  });

  it('prefers the given name and clips long text', () => {
    const named = { ...item('h', 'h1', 'b'), name: 'Title' };
    expect(buildLayers([item('b', 'body'), named], reads)[0]?.label).toBe('Title');
    expect(clip('a'.repeat(70))).toHaveLength(58);
  });

  it('filters keeping ancestors, flattens open rows, and finds ranges', () => {
    const layers = buildLayers(
      [item('b', 'body'), item('d', 'div', 'b'), item('p', 'p', 'd'), item('h', 'h1', 'b')],
      reads,
    );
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
