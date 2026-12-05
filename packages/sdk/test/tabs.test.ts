import { Workbook } from '@usual-office/core';
import { describe, expect, test } from 'vitest';

import { bookOf, metaOf, scriptWorld } from './harness.ts';

function world() {
  const book = bookOf({
    Data: [
      ['Item', 'Price', 'Qty', 'Total'],
      ['Pen', 2, 10, '=B2*C2'],
      ['Pad', 5, 3, '=B3*C3'],
    ],
    Summary: [['Sum', '=SUM(Data!D2:D3)', '=Data!B2']],
  });
  const other = Workbook.create();
  return scriptWorld([
    { meta: metaOf('book-1', 'Shop'), book },
    { meta: metaOf('book-2', 'Archive'), book: other },
  ]);
}

describe('tabs', () => {
  test('are listed, found and added by their kind', async () => {
    const { run } = world();
    const result = await run(`
      const wb = await workbooks.open('https://usualoffice.com/#/sheet/book-1');
      const lookups = wb.addSheet('Lookups', { at: 0 });
      const live = wb.addPage('Live', { html: '<h1>Shop</h1>' });
      return {
        tabs: wb.tabs.map((t) => [t.name, t.kind, t.index]),
        sheets: wb.sheets.map((s) => s.name),
        pages: wb.pages.map((p) => p.name),
        lookups: { id: lookups.id, hidden: lookups.hidden, color: lookups.color },
        live: wb.tab('live').kind,
        html: live.html,
        page: wb.page('Live').name,
      };
    `);
    expect(result).toEqual({
      tabs: [
        ['Lookups', 'sheet', 0],
        ['Data', 'sheet', 1],
        ['Summary', 'sheet', 2],
        ['Live', 'page', 3],
      ],
      sheets: ['Lookups', 'Data', 'Summary'],
      pages: ['Live'],
      lookups: { id: 'n1', hidden: false, color: null },
      live: 'page',
      html: '<h1>Shop</h1>',
      page: 'Live',
    });
  });

  test('say which kind they are when asked for as the other', async () => {
    const { run } = world();
    await expect(
      run(`const wb = await workbooks.open('book-1'); wb.addPage('Live'); wb.sheet('Live');`),
    ).rejects.toThrow('"Live" is a page, not a sheet');
    await expect(run(`(await workbooks.open('book-1')).page('Data');`)).rejects.toThrow(
      '"Data" is a sheet, not a page',
    );
    await expect(run(`(await workbooks.open('book-1')).tab('Nope');`)).rejects.toThrow(
      'There is no tab "Nope". The tabs are: "Data", "Summary", "Live".',
    );
  });

  test('are renamed, duplicated, moved, hidden, shown and coloured', async () => {
    const { run } = world();
    const result = await run(`
      const wb = await workbooks.open('book-1');
      const data = wb.sheet('Data');
      data.rename('Items');
      const copy = data.duplicate();
      const named = data.duplicate({ name: 'Backup', at: 0 });
      copy.move(3);
      data.hide();
      const hidden = data.hidden;
      data.show();
      data.setColor('#2F6FDE');
      return {
        formula: wb.sheet('Summary').range('B1').formulas[0][0],
        tabs: wb.tabs.map((t) => t.name),
        copy: copy.name,
        named: named.index,
        hidden,
        shown: data.hidden,
        color: data.color,
      };
    `);
    expect(result).toEqual({
      formula: '=SUM(Items!D2:D3)',
      tabs: ['Backup', 'Items', 'Summary', 'Copy of Items'],
      copy: 'Copy of Items',
      named: 0,
      hidden: true,
      shown: false,
      color: '#2f6fde',
    });
  });

  test('deleting one gives back the formulas it broke', async () => {
    const { run } = world();
    const result = await run(`
      const wb = await workbooks.open('book-1');
      return wb.sheet('Data').delete();
    `);
    expect(result).toEqual({
      formulas: [
        { cell: 'Summary!B1', formula: '=SUM(Data!D2:D3)', error: '#REF!' },
        { cell: 'Summary!C1', formula: '=Data!B2', error: '#REF!' },
      ],
    });
  });

  test('a workbook keeps one visible tab', async () => {
    const { run } = world();
    await expect(
      run(`const wb = await workbooks.open('book-2'); wb.sheet('Sheet1').delete();`),
    ).rejects.toThrow(/Refused/);
  });

  test('are copied into another workbook opened in the script', async () => {
    const { run, ops } = world();
    const result = await run(`
      const wb = await workbooks.open('book-1');
      const archive = await workbooks.open('book-2');
      const copied = wb.sheet('Data').copyTo(archive, { name: 'Data 2026', at: 0 });
      return { tabs: archive.tabs.map((t) => t.name), total: copied.range('D3').values, json: copied };
    `);
    expect(result).toEqual({
      tabs: ['Data 2026', 'Sheet1'],
      total: [[15]],
      json: { name: 'Data 2026', kind: 'sheet' },
    });
    expect(ops('book-2').map((op) => op.type)).toEqual(['pasteSheet', 'renameSheet', 'moveSheet']);
    expect(ops('book-1')).toEqual([]);
  });

  test('workbooks are made and duplicated, each with its own changes', async () => {
    const { run, host } = world();
    const result = await run(`
      const made = await workbooks.create({ name: 'Plan' });
      made.sheet('Sheet1').range('A1').setValues('Hello');
      const copy = await workbooks.duplicate('book-1', { name: 'Shop copy' });
      copy.sheet('Data').range('A2').setValues('Pencil');
      return { made: [made.name, made.access, made.link], copy: copy.sheet('Data').range('A2').values };
    `);
    expect(result).toEqual({
      made: ['Plan', 'edit', 'https://usualoffice.com/#/sheet/new-2'],
      copy: [['Pencil']],
    });
    expect(host.ops('new-2')).toHaveLength(1);
    expect(host.ops('copy-3')).toHaveLength(1);
  });
});

describe('rows and columns', () => {
  test('are inserted, deleted (saying what broke), hidden, shown and frozen', async () => {
    const { run } = world();
    const result = await run(`
      const wb = await workbooks.open('book-1');
      const data = wb.sheet('Data');
      data.insertRows(2, 2);
      const afterInsert = data.range('A4').values[0][0];
      data.deleteRows(2, 2);
      data.insertColumns('B');
      data.insertColumns(1, 1);
      data.deleteColumns('A');
      data.deleteColumns(2, 1);
      const broken = data.deleteColumns('B');
      data.hideRows('2:3');
      data.hideColumns('C');
      data.showRows('2');
      data.showColumns('C:C');
      data.freeze(1, 1);
      return { afterInsert, broken, header: data.range('A1:C1').values, frozen: data.frozen };
    `);
    expect(result).toEqual({
      afterInsert: 'Pen',
      broken: {
        formulas: [
          { cell: 'Data!C2', formula: '=#REF!*B2', error: '#REF!' },
          { cell: 'Data!C3', formula: '=#REF!*B3', error: '#REF!' },
          { cell: 'Summary!B1', formula: '=SUM(Data!C2:C3)', error: '#REF!' },
          { cell: 'Summary!C1', formula: '=#REF!', error: '#REF!' },
        ],
      },
      header: [['Item', 'Qty', 'Total']],
      frozen: { rows: 1, columns: 1 },
    });
  });

  test('errorsAdded gives the formulas a script left showing an error', async () => {
    const { run, host } = world();
    await run(`
      const wb = await workbooks.open('book-1');
      wb.sheet('Data').range('E2').setValues('=1/0');
    `);
    expect(host.errorsAdded('book-1')).toEqual([
      { sheet: 'Data', cell: 'E2', formula: '=1/0', error: '#DIV/0!' },
    ]);
  });

  test('find gives the cells with the text', async () => {
    const { run } = world();
    const result = await run(`
      const data = (await workbooks.open('book-1')).sheet('Data');
      return {
        some: data.find('p').map((r) => r.address),
        exact: data.find('Pen', { exact: true, caseSensitive: true }).map((r) => r.address),
        formulas: data.find('B2', { formulas: true }).map((r) => r.address),
        within: data.find('P', { within: 'A3:D3' }).map((r) => r.address),
      };
    `);
    expect(result).toEqual({
      some: ['Data!B1', 'Data!A2', 'Data!A3'],
      exact: ['Data!A2'],
      formulas: ['Data!D2'],
      within: ['Data!A3'],
    });
  });
});

describe('names, sites and operations', () => {
  test('defined names are added, read, used as addresses and deleted', async () => {
    const { run } = world();
    const result = await run(`
      const wb = await workbooks.open('book-1');
      const price = wb.addName('PenPrice', 'Data!$B$2', { comment: 'per pen' });
      wb.sheet('Summary').range('A2').setValues('=PenPrice*2');
      const read = {
        names: wb.names.map((n) => [n.name, n.refersTo]),
        range: price.range.address,
        value: wb.range('PenPrice').values,
        onSheet: wb.sheet('Summary').range('PenPrice').values,
        doubled: wb.sheet('Summary').range('A2').values,
      };
      return { ...read, broken: price.delete(), after: wb.names.length };
    `);
    expect(result).toEqual({
      names: [['PenPrice', '=Data!$B$2']],
      range: 'Data!B2',
      value: [[2]],
      onSheet: [[2]],
      doubled: [[4]],
      broken: { formulas: [{ cell: 'Summary!A2', formula: '=PenPrice*2', error: '#NAME?' }] },
      after: 0,
    });
  });

  test('allowed sites are listed, allowed and removed', async () => {
    const { run } = world();
    const result = await run(`
      const wb = await workbooks.open('book-1');
      wb.allowSite('cdn.jsdelivr.net');
      wb.allowSite('*.example.com');
      const both = wb.allowedSites;
      wb.removeSite('*.example.com');
      return { both, one: wb.allowedSites };
    `);
    expect(result).toEqual({
      both: ['cdn.jsdelivr.net', '*.example.com'],
      one: ['cdn.jsdelivr.net'],
    });
  });

  test("workbook.ops applies the engine's operations, checked, sheets by name", async () => {
    const { run, ops } = world();
    const result = await run(`
      const wb = await workbooks.open('book-1');
      wb.ops([
        { type: 'setCell', sheet: 'data', row: 3, col: 0, input: 'Ink' },
        { type: 'freeze', sheet: 'Data', rows: 1, columns: 0 },
      ]);
      return { cell: wb.range('Data!A4').values, frozen: wb.sheet('Data').frozen };
    `);
    expect(result).toEqual({ cell: [['Ink']], frozen: { rows: 1, columns: 0 } });
    expect(ops('book-1')[0]).toEqual({
      type: 'setCell',
      sheet: 'sheet-1',
      row: 3,
      col: 0,
      input: 'Ink',
    });
    await expect(
      run(
        `(await workbooks.open('book-1')).ops([{ type: 'freeze', sheet: 'Data', rows: 'one' }]);`,
      ),
    ).rejects.toThrow(/Operation 1 of 1: "freeze" is not right .*help\("op:freeze"\)/);
    await expect(
      run(`(await workbooks.open('book-1')).ops([{ type: 'freezePanes' }]);`),
    ).rejects.toThrow('there is no operation "freezePanes"');
  });

  test('a change the engine refuses throws its reason and is not kept', async () => {
    const { run, ops } = world();
    await expect(
      run(`(await workbooks.open('book-1')).sheet('Data').rename('Summary');`),
    ).rejects.toThrow(/^Refused: .*\[/);
    expect(ops('book-1')).toEqual([]);
  });
});
