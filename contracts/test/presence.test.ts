// contracts/presence.schema.json and the presence an editor publishes and reads
// (packages/editor/src/presence/, `Selected` in packages/editor/src/selection.ts) say the same:
// the schema's properties are the types' both ways, as required as the types, and what the
// editor publishes and reads is what the schema allows.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterAll, expect, test, vi } from 'vitest';

import { connectPresence, PRESENCE_INTERVAL } from '../../packages/editor/src/presence/connect.ts';
import {
  parsePeers,
  parseSelected,
  type PresenceState,
} from '../../packages/editor/src/presence/presence.ts';
import { publishSelection, type Selected } from '../../packages/editor/src/selection.ts';
import { mayBeAbsent, openSources, root, type Shape } from './source.ts';

/** The JSON Schema keywords presence.schema.json uses. */
type Schema = {
  $ref?: string;
  type?: string;
  const?: unknown;
  enum?: unknown[];
  oneOf?: Schema[];
  required?: string[];
  properties?: Record<string, Schema>;
  items?: Schema;
  minimum?: number;
  $defs?: Record<string, Schema>;
};

const schema = JSON.parse(
  readFileSync(join(root, 'contracts/presence.schema.json'), 'utf8'),
) as Schema;
const PRESENCE = 'packages/editor/src/presence/presence.ts';
const code = openSources([PRESENCE]);
afterAll(() => code[Symbol.dispose]());

function resolve(node: Schema): Schema {
  if (!node.$ref) return node;
  const name = node.$ref.replace('#/$defs/', '');
  const found = schema.$defs?.[name];
  if (!found) throw new Error(`presence.schema.json has no ${node.$ref}.`);
  return found;
}

/** A shape without `undefined`: whether it may be absent is the `required` list's. */
function defined(shape: Shape): Shape {
  if (shape.kind !== 'union') return shape;
  const of = shape.of.filter((s) => s.kind !== 'undefined');
  return of.length === 1 && of[0] ? of[0] : { kind: 'union', of };
}

/** The `kind` a variant of `Selected` has. */
function kindOf(shape: Shape): string | number | boolean | undefined {
  const kind = shape.kind === 'object' ? shape.members.get('kind')?.shape() : undefined;
  return kind?.kind === 'literal' ? kind.value : undefined;
}

/** How a schema's `oneOf` and a union of types differ: each branch is told by its `kind`. */
function compareKinds(path: string, branches: Schema[], of: Shape[]): string[] {
  const problems: string[] = [];
  for (const branch of branches) {
    const kind = resolve(branch).properties?.['kind']?.const;
    const variant = of.find((s) => kindOf(s) === kind);
    if (variant) problems.push(...compare(`${path}[kind=${String(kind)}]`, branch, variant));
    else problems.push(`${path}: the schema's kind ${String(kind)} is not in the type`);
  }
  const kinds = new Set(branches.map((branch) => resolve(branch).properties?.['kind']?.const));
  for (const variant of of.filter((s) => !kinds.has(kindOf(s)))) {
    problems.push(`${path}: the type's kind ${String(kindOf(variant))} is not in the schema`);
  }
  return problems;
}

/** How the schema at `path` and the type differ. */
function compare(path: string, node: Schema, type: Shape): string[] {
  const at = resolve(node);
  const shape = defined(type);
  const of = shape.kind === 'union' ? shape.of : [shape];
  if (at.oneOf) return compareKinds(path, at.oneOf, of);
  if (at.const !== undefined) {
    return shape.kind === 'literal' && shape.value === at.const
      ? []
      : [`${path} is ${JSON.stringify(at.const)} in the schema, not in the type`];
  }
  if (at.enum) {
    const values = of.map((s) => (s.kind === 'literal' ? s.value : undefined));
    const same = values.map(String).toSorted().join() === at.enum.map(String).toSorted().join();
    return same
      ? []
      : [
          `${path} is one of ${JSON.stringify(at.enum)} in the schema, of ${JSON.stringify(values)} in the type`,
        ];
  }
  switch (at.type) {
    case 'string':
      return shape.kind === 'string' ? [] : [`${path} is a string in the schema, not in the type`];
    case 'integer':
    case 'number':
      return shape.kind === 'number' ? [] : [`${path} is a number in the schema, not in the type`];
    case 'array':
      return shape.kind === 'array'
        ? compare(`${path}[]`, at.items ?? {}, shape.of)
        : [`${path} is an array in the schema, not in the type`];
    case 'object': {
      if (shape.kind !== 'object') return [`${path} is an object in the schema, not in the type`];
      const properties = at.properties ?? {};
      const required = new Set(at.required ?? []);
      const problems: string[] = [];
      for (const [name, member] of shape.members) {
        const property = properties[name];
        if (!property) {
          problems.push(`${path}.${name} is in the type, not in the schema`);
          continue;
        }
        if (required.has(name) === mayBeAbsent(member)) {
          problems.push(
            `${path}.${name} is ${required.has(name) ? '' : 'not '}required in the schema, but ${mayBeAbsent(member) ? 'may be absent' : 'always there'} in the type`,
          );
        }
        problems.push(...compare(`${path}.${name}`, property, member.shape()));
      }
      for (const name of Object.keys(properties)) {
        if (!shape.members.has(name))
          problems.push(`${path}.${name} is in the schema, not in the type`);
      }
      return problems;
    }
    default:
      return [`${path}: the test does not read the schema's ${JSON.stringify(at)}`];
  }
}

/** Where `value` is not what the schema at `path` allows. */
function check(path: string, node: Schema, value: unknown): string[] {
  const at = resolve(node);
  if (at.oneOf) {
    const fits = at.oneOf.filter((branch) => check(path, branch, value).length === 0);
    return fits.length === 1 ? [] : [`${path} fits ${fits.length} of the schema's oneOf`];
  }
  if (at.const !== undefined && value !== at.const) return [`${path} is not ${String(at.const)}`];
  if (at.enum && !at.enum.includes(value)) return [`${path} is not one of ${String(at.enum)}`];
  switch (at.type) {
    case 'string':
      return typeof value === 'string' ? [] : [`${path} is not a string`];
    case 'integer':
      return Number.isInteger(value) && (value as number) >= (at.minimum ?? -Infinity)
        ? []
        : [`${path} is not an integer of at least ${at.minimum}`];
    case 'array':
      return Array.isArray(value)
        ? value.flatMap((item, i) => check(`${path}[${i}]`, at.items ?? {}, item))
        : [`${path} is not an array`];
    case 'object': {
      if (typeof value !== 'object' || value === null) return [`${path} is not an object`];
      const record = value as Record<string, unknown>;
      return [
        ...(at.required ?? []).filter((n) => !(n in record)).map((n) => `${path}.${n} is missing`),
        ...Object.entries(at.properties ?? {}).flatMap(([name, property]) =>
          name in record ? check(`${path}.${name}`, property, record[name]) : [],
        ),
      ];
    }
    default:
      return [];
  }
}

/** A value the schema at `node` allows: with every property, or only the required ones. */
function sample(node: Schema, every: boolean): unknown {
  const at = resolve(node);
  if (at.oneOf?.[0]) return sample(at.oneOf[0], every);
  if (at.const !== undefined) return at.const;
  if (at.enum) return at.enum[0];
  switch (at.type) {
    case 'string':
      return 'x';
    case 'integer':
      return at.minimum ?? 0;
    case 'array':
      return [sample(at.items ?? {}, every)];
    case 'object':
      return Object.fromEntries(
        Object.entries(at.properties ?? {})
          .filter(([name]) => every || at.required?.includes(name))
          .map(([name, property]) => [name, sample(property, every)]),
      );
    default:
      throw new Error(`No sample of ${JSON.stringify(at)}.`);
  }
}

const branches = resolve({ $ref: '#/$defs/Selected' }).oneOf ?? [];

test("the schema's properties are PresenceState's, both ways, as required", () => {
  expect(compare('presence', schema, code.shape(PRESENCE, 'PresenceState'))).toEqual([]);
});

test("the schema's Selected is the editor's Selected, both ways", () => {
  expect(branches.length).toBeGreaterThan(0);
  const selected = code.members(PRESENCE, 'PresenceState').get('selection');
  expect(
    compare('Selected', { $ref: '#/$defs/Selected' }, selected?.shape() ?? { kind: 'other' }),
  ).toEqual([]);
});

test('a selection the schema allows is read as it was sent', () => {
  for (const branch of branches) {
    for (const every of [true, false]) {
      const value = sample(branch, every);
      expect(check('selection', branch, value)).toEqual([]);
      expect(parseSelected(value), JSON.stringify(value)).toEqual(value);
    }
  }
});

test('a presence the schema allows is read as a peer', () => {
  for (const branch of branches) {
    const selection = sample(branch, true) as Selected;
    const presence = { ...(sample(schema, true) as PresenceState), tab: selection.tab, selection };
    expect(check('presence', schema, presence)).toEqual([]);
    const [peer] = parsePeers([presence]);
    expect(peer?.author.id).toBe(presence.author.id);
    expect(peer?.tab).toBe(selection.tab);
    expect(peer?.selection, `a ${selection.kind} selection`).toEqual(selection);
  }
});

test('what an editor publishes is what the schema allows', () => {
  const author = { id: 'u-ada', kind: 'person', name: 'Ada Lovelace' } as const;
  const selections: Selected[] = [
    {
      kind: 'doc',
      tab: 't',
      anchor: { paragraph: 'p1', at: 0 },
      focus: { paragraph: 'p1', at: 4 },
      text: 'Kept',
    },
    { kind: 'sheet', tab: 't', sheet: 's1', active: 'B3', ranges: ['A1:C4', 'B3'] },
    { kind: 'canvas', tab: 't', page: undefined, frames: ['f1'], elements: [] },
    { kind: 'canvas', tab: 't', page: 'p1', frames: [], elements: [] },
    { kind: 'slides', tab: 't', slide: 's1', objects: ['o1'] },
  ];
  const published: unknown[] = [];
  const session = {
    author,
    // As the session publishes: what the editor sets, with its author, as JSON carries it.
    presence: {
      set: (state: Record<string, unknown>) =>
        published.push(JSON.parse(JSON.stringify({ ...state, author }))),
      peers: () => [],
    },
    on: () => () => {},
  } as unknown as Parameters<typeof connectPresence>[0];
  vi.useFakeTimers();
  try {
    const editor = { instances: new Map<object, unknown>() };
    const stop = connectPresence(session, editor);
    for (const selected of selections) {
      publishSelection(editor, selected);
      vi.advanceTimersByTime(PRESENCE_INTERVAL);
    }
    stop();
  } finally {
    vi.useRealTimers();
  }
  // The first, with no tab shown; one for each selection; the last, leaving.
  expect(published).toHaveLength(selections.length + 2);
  for (const presence of published) {
    expect(check('presence', schema, presence), JSON.stringify(presence)).toEqual([]);
  }
});
