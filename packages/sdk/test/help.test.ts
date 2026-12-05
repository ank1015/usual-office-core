import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, test } from 'vitest';

import { generated } from '../scripts/generate.ts';
import { API, guide, help } from '../src/index.ts';
import { bookOf, metaOf, scriptWorld } from './harness.ts';

const root = join(import.meta.dirname, '..');

describe('help', () => {
  test('with no topic, lists the globals, the interfaces, the guides and how to ask', () => {
    const index = help();
    expect(index).toContain('  workbooks — The files this agent may open.');
    expect(index).toContain('  Range — ');
    expect(index).toContain('  Format — Each part is optional; null takes it out.');
    expect(index).toContain('Guides: ');
    expect(index).toContain('help("op:addChart")');
  });

  test('gives an interface, a member with the types it names, or all of the API', () => {
    expect(help('Range')).toMatch(
      /^interface Range \{\n {2}\/\*\* With its sheet: "Data!A1:D20"\. \*\//,
    );
    const member = help('Range.setFormat');
    expect(member).toContain(
      'Range.setFormat:\n/** Sets only what is given; null takes a part of the format out. */\nsetFormat(format: Format): void;',
    );
    expect(member).toContain(
      '/** Each part is optional; null takes it out. */\ninterface Format {',
    );
    // A member a sheet has as a tab.
    expect(help('Sheet.rename')).toContain('rename(name: string): void;');
    expect(help('workbooks')).toContain('interface Workbooks {');
    expect(help('api')).toBe(API);
  });

  test('gives the operations, one, and the functions', () => {
    expect(help('ops')).toContain('\naddChart: ');
    const schema = JSON.parse(help('op:addChart')) as { properties: object; $defs: object };
    expect(Object.keys(schema.properties)).toContain('spec');
    expect(Object.keys(schema.$defs)).toContain('ChartSpec');
    expect(Object.keys(schema.$defs)).not.toContain('PivotTable');
    expect(help('functions')).toMatch(/\nMath: .*\bSUM\b/);
    expect(help('function:sum')).toMatch(/^SUM\(/);
  });

  test('says what it has when a topic is not there', () => {
    expect(() => help('Rnage')).toThrow('No topic "Rnage". Did you mean "Range"');
    expect(() => help('getValues')).toThrow('help() lists them');
    expect(() => help('setformat')).toThrow('Did you mean "Range.setFormat"');
    expect(() => help('op:addChrt')).toThrow('Did you mean "op:addChart"');
    expect(() => guide('nope')).toThrow('There is no guide "nope"');
  });

  test('is a call in a script', async () => {
    const { run } = scriptWorld([{ meta: metaOf('b', 'B'), book: bookOf({ Data: [] }) }]);
    expect(await run(`return help('Chart');`)).toBe(help('Chart'));
    expect(await run(`return help();`)).toBe(help());
  });
});

describe('the generated text', () => {
  test('is what scripts/generate.ts writes: run it after changing api.d.ts, a guide or the client', () => {
    expect(readFileSync(join(root, 'src', 'generated.ts'), 'utf8')).toBe(generated());
  });
});

/** The interfaces whose members are handles' properties and methods. */
const HANDLES = [
  'Workbooks',
  'Workbook',
  'Tab',
  'Sheet',
  'Range',
  'Table',
  'Chart',
  'NamedRange',
  'Page',
  'Thread',
  'DocComment',
  'CommentThread',
  'ConditionalFormat',
  'PageWorkbook',
  'PageSheet',
  'PageRange',
  'PageTable',
  'Doc',
  'DocTable',
  'Paragraph',
  'TextRange',
  'PageDoc',
  'PageParagraph',
];

test('every member of the API is used in a test of this package', () => {
  const tests = ['script', 'tabs', 'looks', 'tables', 'pages', 'page-mode', 'docs', 'markdown']
    .map((name) => readFileSync(join(import.meta.dirname, `${name}.test.ts`), 'utf8'))
    .join('\n');
  const members = HANDLES.flatMap((name) => {
    const body = /\{([\s\S]*)\}/.exec(help(name))?.[1] ?? '';
    return [...body.matchAll(/^ {2}(?:readonly )?([A-Za-z]+)[(?:]/gm)].map(
      (m) => `${name}.${m[1]}`,
    );
  });
  expect(members.length).toBeGreaterThan(100);
  const unused = members.filter((m) => !tests.includes(`.${m.split('.')[1]}`));
  expect(unused).toEqual([]);
});
