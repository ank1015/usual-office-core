// Scripts as agents write them (docs/plans/agent-scripts.md), type-checked against api.d.ts by
// `pnpm check` (tsconfig.api.json). Each is the body of a script: `run` wraps it in an async
// function, so it may await and return.

export async function summarize(link: string) {
  const [file] = await workbooks.list({ query: 'budget' });
  const wb = await workbooks.open(file?.id ?? link);
  const map = wb.describe();
  const data = wb.sheet('Data');
  const rows = data.table('Sales').rows;
  const s = wb.addSheet('Summary', { at: 0 });
  s.range('A1').setValues([
    ['Region', 'Sales'],
    ...rows.map((r) => [r['Region'] ?? null, r['Sales'] ?? null]),
  ]);
  s.range('C2:C9').setValues('=B2/SUM($B$2:$B$9)');
  s.range('A1:C1').setStyle('Heading 2');
  s.range('C2:C9').setNumberFormat('0.0%');
  s.addTable('A1:C9', { name: 'BySales', style: 'Medium 2' });
  s.addChart({ type: 'bar', data: 'A1:B9', title: 'Sales by region', at: 'E2' });
  s.range('A:C').autofitColumns();
  s.freeze(1);
  wb.sheet('Lookups').hide();
  const { formulas } = wb.tab('Old').delete();
  if (formulas.length > 0) return { broken: formulas };
  return { tabs: map.tabs.length, help: help('Chart') };
}

export async function tidy(id: string) {
  const wb = await workbooks.open(id);
  for (const sheet of wb.sheets) {
    const used = sheet.usedRange;
    used.row(0).setFormat({ bold: true, fill: '#1F4E79', color: '#FFFFFF' });
    used.setBorders('outside', { style: 'medium' });
    used.addConditionalFormat({
      type: 'value',
      operator: '>',
      value: 100,
      format: { fill: '#C6EFCE' },
    });
    const found = sheet.find('TODO');
    for (const cell of found) cell.setNote('Left to do');
  }
  const page = wb.page('Live');
  const problems = page.editHtml('<h1>Old</h1>', '<h1>New</h1>');
  for (const thread of page.comments) if (!thread.resolved) thread.reply('Done');
  return problems?.sites ?? [];
}

export async function copyAcross(from: string, to: string) {
  const source = await workbooks.open(from);
  const target = await workbooks.duplicate(to, { name: 'Working copy' });
  const copied = source.sheet('Data').copyTo(target, { name: 'Data (copy)' });
  copied.range('A1:D1').copyTo('F1', { only: 'formats' });
  target.ops([{ type: 'freeze', sheet: copied.name, rows: 1, columns: 0 }]);
  return { name: copied.name, tabs: target.tabs.map((t) => t.kind) };
}

/** Office.js's way of writing: assignments do what the methods do. */
export function assignments(sheet: Sheet) {
  const r = sheet.range('A1:B2');
  r.values = [
    [1, 2],
    [3, 4],
  ];
  r.formulas = '=ROW()';
  r.numberFormat = '0.0%';
  r.style = 'Total';
  return r.values;
}

/** A document written as Markdown, then changed a paragraph and a word at a time (help("docs")). */
export async function writeUp(link: string) {
  const wb = await workbooks.open(link);
  const doc = wb.addDoc('Q3 review', { markdown: '# Summary\n\n- Sales up\n- Costs flat' });
  doc.paragraph(0).insertParagraphAfter('Prepared for the board', { style: 'Subtitle' });
  const [found] = doc.find('Sales up');
  found?.setFormat({ bold: true });
  doc.replace('flat', 'held flat');
  const added: Paragraph[] = doc.insertMarkdown('## Next\n\n1. Hire', {
    after: doc.paragraphs.length - 1,
  });
  added[0]?.setFormat({ spaceBefore: 18, list: null });
  return { outline: doc.describe().outline, markdown: doc.markdown, styles: doc.styles.length };
}
