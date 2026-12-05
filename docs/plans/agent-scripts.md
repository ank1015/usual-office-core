# Plan: agents work by running scripts

The MCP reworked around one tool, `run`, that runs an agent's JavaScript against a typed API
([0025](../decisions/0025-agents-work-by-running-scripts.md)). Designed a part at a time, from
how real work is done; each part decided is written here and in a decision.

## Goals

1. Easy for agents to work in workbooks: one script does a task, with an API they can guess.
2. Workbooks agents make are useful and look finished, not only correct.
3. Fast and cheap: few round trips, and only answers, not data, reach the agent.

## Today

14 tools (`apps/server/src/mcp/tools.ts`, `render.ts`): `list_files`, `create_file`,
`list_sheets`, `sheet_summary`, `read_range`, `find`, `set_values`, `insert_rows`,
`delete_rows`, `apply_operations` (the engine's ~130 operations), `operation_schema`,
`read_page`, `write_page`, `render_page`. Most work is `apply_operations`, after looking up each
operation's shape.

## The API, as decided so far

### Workbooks — decided (0025)

```ts
declare const workbooks: {
  /** Files the agent may open, most recently changed first; those matching `query` if given. */
  list(options?: { query?: string }): Promise<WorkbookInfo[]>;
  /** By ID or link (usualoffice.com/#/sheet/…). Loaded whole: reads after this are at once. */
  open(idOrLink: string): Promise<Workbook>;
  /** A new workbook, the same object `open` gives. Refused with an agent link. */
  create(options: { name: string }): Promise<Workbook>;
  /** A copy, opened. Refused with an agent link. */
  duplicate(idOrLink: string, options: { name: string }): Promise<Workbook>;
};

interface WorkbookInfo {
  id: string;
  name: string;
  /** When it last changed, ISO 8601, UTC. */
  changed: string;
  tabs: { name: string; kind: 'sheet' | 'page' }[];
  /** What the agent may do in it. */
  access: 'edit' | 'view';
}
```

- Changes a script makes in a workbook are sent as one change when the script ends; a script
  that throws sends none.
- A script may open several workbooks; each one's change is sent on its own, and the result says
  which were made and which refused.

```js
const [file] = await workbooks.list({ query: 'budget' });
const wb = await workbooks.open(file.id);
// … reads at once, changes kept …
return { done: true }; // the change is sent here
```

### Tabs — decided (0025)

```ts
interface Workbook {
  readonly id: string;
  readonly name: string;
  /** In tab order. */
  readonly tabs: Tab[];
  /** Any kind, by name or ID. Throws if there is none. */
  tab(nameOrId: string): Tab;
  /** Throw if there is none, or it is a tab of another kind ("Live is a page"). */
  sheet(nameOrId: string): Sheet;
  page(nameOrId: string): Page;
  addSheet(name: string, options?: { at?: number }): Sheet;
  addPage(name: string, options?: { html?: string; at?: number }): Page;
}

interface Tab {
  readonly id: string;
  readonly name: string;
  readonly kind: 'sheet' | 'page';
  readonly hidden: boolean;
  /** A hex colour, or none. */
  readonly color: string | null;
  rename(name: string): Broken;
  /** Placed after this one ("Copy of …") unless asked otherwise. */
  duplicate(options?: { name?: string; at?: number }): Tab;
  delete(): Broken;
  move(index: number): void;
  hide(): void;
  show(): void;
  setColor(color: string | null): void;
  /** Into another workbook open in this script. */
  copyTo(workbook: Workbook, options?: { name?: string; at?: number }): Tab;
}

/** What a change broke: the formulas that now show an error. */
interface Broken {
  formulas: { sheet: string; cell: string; formula: string; error: string }[];
}
```

- A workbook keeps one visible tab: deleting or hiding the last is refused.
- `Broken` is the start of a rule for every change: it says what it broke.

```js
const wb = await workbooks.open(link);
const summary = wb.addSheet('Summary', { at: 0 });
wb.sheet('Lookups').hide();
const { formulas } = wb.tab('Old').delete();
if (formulas.length) console.log('Now #REF!', formulas);
```

### Pages — decided (0025, 0026)

```ts
interface Page extends Tab {
  /** As written, without the IDs the engine gives its elements (`data-uid`). */
  readonly html: string;
  setHtml(html: string): Problems;
  /** One exact piece: refused if `oldText` is not in the page, or is twice without `all`. */
  editHtml(oldText: string, newText: string, options?: { all?: boolean }): Problems;
  readonly comments: Thread[];
}

/** What is wrong that is seen without running the page: for now, sites it is not allowed. */
interface Problems {
  sites: { site: string; used: string }[];
}

/** On a sheet's cell or a page's element; the same on both. */
interface Thread {
  readonly id: string;
  /** A sheet: its cell ("B2"). A page: its element's start tag and text. */
  readonly at: string;
  readonly resolved: boolean;
  readonly messages: { author: string; text: string; time: string }[];
  reply(text: string): void;
  resolve(): void;
}
```

- A page's HTML is written as text, as agents edit code: no API of its elements. A write is
  compared with the page as it was, and made as the element operations it is where it can be
  (`apps/web/src/sheet/page/pagePatch.ts` compares so already), so that it merges with a person's
  edit made at the same time; the elements' IDs are carried over, so comments stay on them.
- A page's own scripts reach the workbook by the sheet API of scripts: its cells only (no files,
  tabs or pages), reads awaited, changes only as a person clicks or types (0024), and
  `wb.onChange(fn)`. Until it is designed, `window.usual` as now (0026).
- No bindings, no `data-bind` (0026).
- A page is seen by a preview link (`await page.preview()`, decision 0028), not a picture. Not in scripts: elements'
  methods, an agent starting a thread on a page's element (it starts one on a cell).

### Sheets, ranges, looks, help, pages' JavaScript — decided (0027)

The whole API, with what each part does, is [`packages/sdk/api.d.ts`](../../packages/sdk/api.d.ts):
`help()` gives agents that file, a part of it, or a guide. In short:

```js
const wb = await workbooks.open(link);
const map = wb.describe(); // tabs; each sheet's blocks of data, tables, charts, errors
const data = wb.sheet('Data');
const sales = data.table('Sales').rows; // [{ Region: 'EU', Sales: 1200 }, …]
const s = wb.addSheet('Summary', { at: 0 });
s.range('A1').setValues([['Region', 'Sales'], ...rows]); // typed, as a person types
s.range('C2:C9').setValues('=B2/SUM($B$2:$B$9)'); // one formula, filled down
s.range('A1:C1').setStyle('Heading 2');
s.range('C2:C9').setNumberFormat('0.0%');
s.addTable('A1:C9', { name: 'BySales', style: 'Medium 2' });
s.addChart({ type: 'bar', data: 'A1:B9', title: 'Sales by region', at: 'E2' });
s.range('A:C').autofitColumns();
s.freeze(1);
return help('Chart'); // the API and guides, by asking
```

In a page, `workbook` has the cells and tables, every read a promise:

```js
const rows = await workbook.sheet('Data').table('Sales').rows;
workbook.onChange(draw);
```

## Next

- [ ] Seeing what was made: a picture of sheets and pages, or the errors people's views saw.
- [ ] The rest of `Workbook`: renaming the file; themes.
- [ ] Tasks to measure by: real ones, run against today's tools and the new.
