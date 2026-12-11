// What is suggested under a formula as it is typed: functions, defined names and tables whose
// names start with the name being typed, as Excel's list has them, or, inside a table reference's brackets (`Sales[`), the table's columns.

import { type Suggestion, suggestionsFor } from './catalog.ts';
import { columnAtCaret, escapeColumn, type RefContext, tableNamed } from './tableRefs.ts';
import { isFormula, nameAtCaret, tokenize } from './tokens.ts';

/** Excel's special items of a table, offered when `#` is typed in its brackets. */
const SPECIFIERS = ['#All', '#Data', '#Headers', '#This Row', '#Totals'];

export type Offered = {
  /** Where what is typed starts: a suggestion takes its place, up to the caret. */
  start: number;
  typed: string;
  list: Suggestion[];
};

export function suggestionsAt(
  text: string,
  caret: number,
  context: RefContext,
): Offered | undefined {
  if (!isFormula(text)) return undefined;
  const columns = columnsAt(text, caret, context);
  if (columns !== undefined) return columns.list.length === 0 ? undefined : columns;
  const typed = nameAtCaret(text, caret);
  if (typed === undefined) return undefined;
  const lower = typed.name.toLowerCase();
  const list: Suggestion[] = [
    ...suggestionsFor(typed.name).map((f) => ({
      name: f.name,
      description: f.description,
      group: 'Functions',
      insert: `${f.name}(`,
    })),
    ...(context.names ?? [])
      .filter((n) => n.name.toLowerCase().startsWith(lower))
      .toSorted((a, b) => a.name.localeCompare(b.name))
      .map((n) => ({
        name: n.name,
        // Excel shows a name's comment, else what it refers to.
        description: n.comment === undefined || n.comment === '' ? n.refersTo : n.comment,
        group: 'Names',
        insert: n.name,
      })),
    ...context.tables
      .filter((t) => t.name.toLowerCase().startsWith(lower))
      .map((t) => ({ name: t.name, description: '', group: 'Tables', insert: t.name })),
  ];
  return list.length === 0
    ? undefined
    : {
        start: typed.start,
        typed: typed.name,
        list: list.toSorted((a, b) => a.name.localeCompare(b.name)),
      };
}

/** The columns of the table whose brackets the caret is in, that start with what is typed. */
function columnsAt(text: string, caret: number, context: RefContext): Offered | undefined {
  const token = tokenize(text).find((t) => t.kind === 'table' && t.start < caret && caret <= t.end);
  if (token === undefined) return undefined;
  const at = columnAtCaret(text, token, caret);
  if (at === undefined) return undefined;
  const table = tableNamed(at.table, context);
  if (table === undefined) return undefined;
  const lower = at.typed.toLowerCase();
  const close = text[caret] === ']' ? '' : ']';
  const names = at.typed.startsWith('#') ? SPECIFIERS : table.columns;
  const list = names
    .filter((name) => name.toLowerCase().startsWith(lower))
    .map((name) => ({
      name,
      description: '',
      group: table.name,
      insert: (name.startsWith('#') ? name : escapeColumn(name)) + close,
    }));
  return { start: at.start, typed: at.typed, list };
}
