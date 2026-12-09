export function fromTsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let i = 0;
  const s = text.replaceAll('\r\n', '\n');
  while (i <= s.length) {
    let cell: string | undefined;
    if (s[i] === '"') {
      // Quoted only when a closing quote ends the cell: a cell may start with a quote.
      let j = i + 1;
      let out = '';
      for (;;) {
        const q = s.indexOf('"', j);
        if (q === -1) break;
        if (s[q + 1] === '"') {
          out += s.slice(j, q + 1);
          j = q + 2;
          continue;
        }
        if (q + 1 === s.length || s[q + 1] === '\t' || s[q + 1] === '\n') {
          cell = out + s.slice(j, q);
          i = q + 1;
        }
        break;
      }
    }
    if (cell === undefined) {
      let end = i;
      while (end < s.length && s[end] !== '\t' && s[end] !== '\n') end++;
      cell = s.slice(i, end);
      i = end;
    }
    row.push(cell);
    if (i >= s.length) {
      rows.push(row);
      break;
    }
    if (s[i] === '\n') {
      rows.push(row);
      row = [];
    }
    i++;
  }
  // A last line break ends the last row rather than starting an empty one.
  const lastRow = rows.at(-1);
  if (rows.length > 1 && lastRow?.length === 1 && lastRow[0] === '') rows.pop();
  return rows;
}

export function cellText(node: Node): string {
  let out = '';
  for (const child of node.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) out += (child.textContent ?? '').replaceAll(/\s+/g, ' ');
    else if (child.nodeName === 'BR') out += '\n';
    else if (/^(P|DIV|LI)$/.test(child.nodeName)) out += `\n${cellText(child)}\n`;
    else out += cellText(child);
  }
  return out;
}

/** An HTML table's cells, spans filled with empty cells; `undefined` without a table. */
export function fromHtml(html: string): string[][] | undefined {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const table = doc.querySelector('table');
  if (table === null) return;
  const grid: string[][] = [];
  Array.from(table.rows).forEach((tr, r) => {
    grid[r] ??= [];
    let c = 0;
    for (const td of Array.from(tr.cells)) {
      const row = grid[r] ?? [];
      while (row[c] !== undefined) c++;
      const text = cellText(td)
        .split('\n')
        .map((l) => l.trim())
        .join('\n')
        .replace(/^\n+|\n+$/g, '');
      for (let dr = 0; dr < Math.max(1, td.rowSpan); dr++) {
        const spanned = (grid[r + dr] ??= []);
        for (let dc = 0; dc < Math.max(1, td.colSpan); dc++) {
          spanned[c + dc] = dr === 0 && dc === 0 ? text : '';
        }
      }
      c += Math.max(1, td.colSpan);
    }
  });
  const width = Math.max(0, ...grid.map((row) => row.length));
  return grid.map((row) => Array.from({ length: width }, (_, i) => row[i] ?? ''));
}
