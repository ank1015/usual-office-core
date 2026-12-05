// The MCP endpoint's `run` tool, driven by the SDK's MCP client as an agent signed in for a
// person, on workbooks kept in memory (the test hook, in place of the workbooks' rooms): scripts
// that list, open, read, write, make and copy files, and what is sent when they end. The sandbox's
// own limits, quickly, are test/sandbox.test.ts.

import type { Client } from '@modelcontextprotocol/client';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import { agentLink, connect, makeFile, mcpClient, run, script, scriptError } from './agents.ts';
import { AGENT_ORIGIN, type Server, startServer } from './worker.ts';

let server: Server;
beforeAll(async () => {
  server = await startServer({ origin: AGENT_ORIGIN });
});
afterAll(() => server.dispose());

let agent: Client;
let session: string;
let file: string;
beforeEach(async () => {
  await server.reset();
  const sam = await connect(server, 'sam@example.com', 'Claude');
  session = sam.session;
  agent = await mcpClient(server, sam.tokens.access_token);
  file = await makeFile(agent, 'Budget', [
    ['Rent', 1200],
    ['Food', 300],
  ]);
});

type Placed = {
  author: { id: string; name: string };
  device: string;
  count: number;
  time: { unixMs: number; utcOffsetMinutes: number };
  ops: unknown[];
};

async function placed(id = file): Promise<Placed[]> {
  const response = await server.fetch(`/mcp/memory/changes?file=${id}`);
  return ((await response.json()) as { changes: Placed[] }).changes;
}

const link = (id: string) => `${AGENT_ORIGIN}/#/sheet/${id}`;

/** Kim's agent, and a file of Kim's shared with Sam to view. */
async function sharedToView(): Promise<string> {
  const kim = await connect(server, 'kim@example.com');
  const kimAgent = await mcpClient(server, kim.tokens.access_token);
  const shared = await makeFile(kimAgent, 'Report', [['kept']]);
  await makeFile(kimAgent, 'Private');
  const sam = await server.db
    .prepare("SELECT id FROM accounts WHERE email = 'sam@example.com'")
    .first('id');
  await server.db
    .prepare(
      "INSERT INTO file_access (file_id, account_id, role, created_at) VALUES (?1, ?2, 'view', 0)",
    )
    .bind(shared, sam)
    .run();
  return shared;
}

test('its one tool is run, described, with its argument', async () => {
  const { tools } = await agent.listTools();
  expect(tools.map((tool) => tool.name)).toEqual(['run']);
  for (const tool of tools) {
    expect(tool.description?.length).toBeGreaterThan(20);
    expect(tool.inputSchema.type).toBe('object');
  }
  expect(tools[0]?.inputSchema.required).toEqual(['script']);
});

describe('files', () => {
  test('workbooks.create makes a workbook owned by the person, once the script ends', async () => {
    const row = await server.db
      .prepare(
        'SELECT files.name, accounts.email FROM files JOIN accounts ON accounts.id = files.owner_id WHERE files.id = ?1',
      )
      .bind(file)
      .first();
    expect(row).toEqual({ name: 'Budget', email: 'sam@example.com' });
    // Its content, the script's one change, credited to the agent.
    expect(await placed()).toEqual([
      {
        id: expect.any(String),
        device: expect.stringMatching(/^agent:/),
        count: 0,
        time: { unixMs: expect.any(Number), utcOffsetMinutes: 0 },
        author: { id: expect.stringMatching(/^agent:/), name: 'Claude (for sam@example.com)' },
        engine: expect.any(String),
        ops: expect.arrayContaining([expect.objectContaining({ type: 'setCell', input: 'Rent' })]),
      },
    ]);
  });

  test('a workbook the script made is opened again by its ID or link, as the same one', async () => {
    const { result, workbooks } = await script(
      agent,
      `const made = await workbooks.create({ name: 'Plan' });
       made.sheet('Sheet1').range('A1').setValues([['first']]);
       const again = await workbooks.open(made.link);
       again.sheet('Sheet1').range('A2').setValues([['second']]);
       return [again.id === made.id, again.sheet('Sheet1').range('A1:A2').values];`,
    );
    expect(result).toEqual([true, [['first'], ['second']]]);
    expect(workbooks).toEqual([
      { name: 'Plan', link: expect.any(String), change: { placed: true, version: 1 } },
    ]);
  });

  test('workbooks.list gives the files it may open, newest first, with their tabs and access', async () => {
    const shared = await sharedToView();
    const { result } = await script(agent, 'return await workbooks.list();');
    expect(result).toEqual([
      {
        id: shared,
        name: 'Report',
        link: link(shared),
        changed: expect.stringMatching(/^\d{4}-\d\d-\d\dT.*Z$/),
        tabs: [{ name: 'Sheet1', kind: 'sheet' }],
        access: 'view',
      },
      {
        id: file,
        name: 'Budget',
        link: link(file),
        changed: expect.any(String),
        tabs: [{ name: 'Sheet1', kind: 'sheet' }],
        access: 'edit',
      },
    ]);
    const found = await script(
      agent,
      "return (await workbooks.list({ query: 'BUD' })).map((f) => f.name);",
    );
    expect(found.result).toEqual(['Budget']);
  });

  test('a file is opened by its ID or its link; one it may not open is not found', async () => {
    const { result } = await script(
      agent,
      `const a = await workbooks.open(${JSON.stringify(file)});
       const b = await workbooks.open(${JSON.stringify(link(file))});
       return [a.name, a.access, a.link, b.id];`,
    );
    expect(result).toEqual(['Budget', 'edit', link(file), file]);
    const kim = await connect(server, 'kim@example.com');
    const theirs = await makeFile(await mcpClient(server, kim.tokens.access_token), 'Theirs');
    for (const name of [theirs, link(theirs), 'nothing', 'not a file at all']) {
      const { error } = await scriptError(agent, `await workbooks.open(${JSON.stringify(name)});`);
      expect(error).toEqual({
        message: `Error: There is no file "${name}" that this agent may open. workbooks.list() gives those it may.`,
        line: 1,
      });
    }
  });

  test("a share link's file is opened only if the agent may open it anyway", async () => {
    const response = await server.fetch(`/api/files/${file}/link`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: session },
      body: JSON.stringify({ enabled: true, role: 'view' }),
    });
    const { path } = (await response.json()) as { path: string };
    const shareLink = `${AGENT_ORIGIN}${path}`;
    expect(
      await script(agent, `return (await workbooks.open(${JSON.stringify(shareLink)})).id;`),
    ).toMatchObject({
      result: file,
    });
    const kim = await connect(server, 'kim@example.com');
    const kimAgent = await mcpClient(server, kim.tokens.access_token);
    expect(
      (await scriptError(kimAgent, `await workbooks.open(${JSON.stringify(shareLink)});`)).error
        ?.message,
    ).toContain('There is no file');
  });

  test('workbooks.duplicate copies a file into a new one, opened, and leaves it as it was', async () => {
    const { result, workbooks } = await script(
      agent,
      `const copy = await workbooks.duplicate(${JSON.stringify(file)}, { name: 'Budget 2027' });
       copy.sheet('Sheet1').range('B1').setValues([[1300]]);
       return { id: copy.id, name: copy.name, access: copy.access };`,
    );
    const copy = (result as { id: string }).id;
    expect(result).toEqual({ id: copy, name: 'Budget 2027', access: 'edit' });
    expect(copy).not.toBe(file);
    expect(workbooks).toEqual([
      { name: 'Budget 2027', link: link(copy), change: { placed: true, version: 1 } },
    ]);
    const read = await script(
      agent,
      `const copy = await workbooks.open(${JSON.stringify(copy)});
       const source = await workbooks.open(${JSON.stringify(file)});
       return [copy.sheet('Sheet1').range('A1:B2').values, source.sheet('Sheet1').range('B1').values];`,
    );
    expect(read.result).toEqual([
      [
        ['Rent', 1300],
        ['Food', 300],
      ],
      [[1200]],
    ]);
    // The copy's history starts at the copy.
    expect(await placed(copy)).toHaveLength(1);
  });

  test('a file it may only view is read, and a change to it is refused, sending nothing', async () => {
    const shared = await sharedToView();
    expect(
      await script(
        agent,
        `return (await workbooks.open(${JSON.stringify(shared)})).sheet('Sheet1').range('A1').values;`,
      ),
    ).toMatchObject({ result: [['kept']] });
    const { error } = await scriptError(
      agent,
      `const wb = await workbooks.open(${JSON.stringify(shared)});\nwb.sheet('Sheet1').range('A1').setValues([['changed']]);`,
    );
    expect(error).toEqual({
      message: 'Error: You may only view "Report": it cannot be changed.',
      line: 2,
    });
    expect(await placed(shared)).toHaveLength(1);
  });
});

describe('reading and changing', () => {
  test('a script reads at once and writes, and its changes are one envelope, sent as it ends', async () => {
    const answer = await script(
      agent,
      `const wb = await workbooks.open(${JSON.stringify(file)});
       const sheet = wb.sheet('Sheet1');
       const rows = sheet.range('A1:B2').values;
       sheet.range('A3').setValues([['Total', '=SUM(B1:B2)']]);
       wb.addSheet('Summary');
       console.log('total', sheet.range('B3').values[0][0]);
       return { rows, total: sheet.range('B3').values, formula: sheet.range('B3').formulas, tabs: wb.tabs.map((t) => t.name) };`,
    );
    expect(answer).toEqual({
      result: {
        rows: [
          ['Rent', 1200],
          ['Food', 300],
        ],
        total: [[1500]],
        formula: [['=SUM(B1:B2)']],
        tabs: ['Sheet1', 'Summary'],
      },
      logs: ['total 1500'],
      workbooks: [{ name: 'Budget', link: link(file), change: { placed: true, version: 2 } }],
    });
    const changes = await placed();
    expect(changes).toHaveLength(2);
    expect(changes[1]).toMatchObject({
      count: 1,
      author: { name: 'Claude (for sam@example.com)' },
    });
    expect(changes[1]?.ops.map((op) => (op as { type: string }).type)).toEqual([
      'setCell',
      'setCell',
      'addSheet',
    ]);
    // Seen by the next script.
    expect(
      await script(
        agent,
        `return (await workbooks.open(${JSON.stringify(file)})).range('Sheet1!B3').values;`,
      ),
    ).toEqual({ result: [[1500]] });
  });

  test('a script that throws sends nothing, and makes no file; it says its line and keeps its logs', async () => {
    const answer = await run(
      agent,
      `const wb = await workbooks.open(${JSON.stringify(file)});
       wb.sheet('Sheet1').range('A1').setValues([['gone']]);
       await workbooks.create({ name: 'Never' });
       console.log('about to fail');
       throw new Error('not today');`,
    );
    expect(answer).toEqual({
      isError: true,
      error: { message: 'Error: not today', line: 5 },
      logs: ['about to fail'],
    });
    expect(await placed()).toHaveLength(1);
    const { result } = await script(agent, 'return (await workbooks.list()).map((f) => f.name);');
    expect(result).toEqual(['Budget']);
  });

  test('a change the engine refuses throws in the script, at its line', async () => {
    const { error } = await scriptError(
      agent,
      `const wb = await workbooks.open(${JSON.stringify(file)});\nwb.ops([{ type: 'removeSheet', sheet: wb.sheet('Sheet1').id }]);`,
    );
    expect(error?.line).toBe(2);
    expect(await placed()).toHaveLength(1);
  });

  test('two workbooks in one run: each its own change, said apart; one only read is not said', async () => {
    const other = await makeFile(agent, 'Other');
    const shared = await sharedToView();
    const { workbooks } = await script(
      agent,
      `const a = await workbooks.open(${JSON.stringify(file)});
       const b = await workbooks.open(${JSON.stringify(other)});
       const c = await workbooks.open(${JSON.stringify(shared)});
       b.sheet('Sheet1').range('A1').setValues([[a.sheet('Sheet1').range('B1').values[0][0] * 2]]);
       a.sheet('Sheet1').range('C1').setValues([['copied']]);`,
    );
    expect(workbooks).toEqual([
      { name: 'Budget', link: link(file), change: { placed: true, version: 2 } },
      { name: 'Other', link: link(other), change: { placed: true, version: 1 } },
    ]);
  });

  test('one change too large is refused, saying to split the work; the other is placed', async () => {
    const other = await makeFile(agent, 'Other');
    const { workbooks } = await script(
      agent,
      `const big = await workbooks.open(${JSON.stringify(file)});
       const small = await workbooks.open(${JSON.stringify(other)});
       big.sheet('Sheet1').range('A1').setValues(Array.from({ length: 600 }, () => ['x'.repeat(2000)]));
       small.sheet('Sheet1').range('A1').setValues([[1]]);`,
    );
    expect(workbooks).toEqual([
      {
        name: 'Budget',
        link: link(file),
        change: {
          refused:
            'The change is over 1 MB, too large to send as one: nothing was changed. Split the work across runs.',
        },
      },
      { name: 'Other', link: link(other), change: { placed: true, version: 1 } },
    ]);
  });

  test('the formulas a script left showing an error are said', async () => {
    const { workbooks } = await script(
      agent,
      `const wb = await workbooks.open(${JSON.stringify(file)});
       wb.sheet('Sheet1').range('C1').setValues([['=B1/0']]);`,
    );
    expect(workbooks?.[0]?.errorsAdded).toEqual([
      { sheet: 'Sheet1', cell: 'C1', formula: '=B1/0', error: '#DIV/0!' },
    ]);
  });
});

describe('limits', () => {
  test('a script opens at most five workbooks; the same one twice is once', async () => {
    const ids = [file];
    for (let i = 0; i < 5; i++) ids.push(await makeFile(agent, `File ${i}`));
    const { error } = await scriptError(
      agent,
      `const ids = ${JSON.stringify(ids)};
       await workbooks.open(ids[0]);
       await workbooks.open(ids[0]);
       for (const id of ids) await workbooks.open(id);`,
    );
    expect(error).toEqual({
      message: 'Error: A script opens at most 5 workbooks: work on the others in another run.',
      line: 4,
    });
  });

  test('the script, the result and the logs are held to a size', async () => {
    const long = await run(agent, `return 1;${' '.repeat(200_000)}`);
    expect(long.isError).toBe(true);
    expect(long.error?.message).toContain('at most 200000');
    const big = await script(
      agent,
      `for (let i = 0; i < 2000; i++) console.log('line', i);
       return Array.from({ length: 5000 }, (_, i) => i);`,
    );
    expect(typeof big.result).toBe('string');
    expect((big.result as string).length).toBe(20_000);
    expect(big.cut).toEqual([
      expect.stringContaining('result: 23891 characters of JSON'),
      expect.stringContaining('logs: past 10000 characters'),
    ]);
  });

  test('a script recursing too deep is stopped, saying so', async () => {
    const { error } = await scriptError(agent, 'const f = (n) => f(n + 1) + 1;\nf(0);');
    expect(error?.message).toContain('went too deep');
  });
});

describe('an agent link', () => {
  test('reaches its one file, and cannot make files', async () => {
    const other = await makeFile(agent, 'Other');
    const { token } = await agentLink(server, session, file, 'edit');
    const linked = await mcpClient(server, token);
    expect(
      await script(linked, 'return (await workbooks.list()).map((f) => [f.id, f.access]);'),
    ).toEqual({
      result: [[file, 'edit']],
    });
    expect(
      (await scriptError(linked, `await workbooks.open(${JSON.stringify(other)});`)).error?.message,
    ).toContain('There is no file');
    expect(
      (await scriptError(linked, "await workbooks.create({ name: 'More' });")).error?.message,
    ).toBe(
      'Error: This agent has a link to one file: it cannot make files. Work in that file, or ask the person for a connection to their account.',
    );
    expect(
      (
        await scriptError(
          linked,
          `await workbooks.duplicate(${JSON.stringify(file)}, { name: 'Copy' });`,
        )
      ).error?.message,
    ).toContain('cannot make copies of files');
  });
});

test("without the test hook, scripts work on the server's workbooks, in their rooms", async () => {
  const rooms = await startServer({ origin: AGENT_ORIGIN, memoryWorkbooks: false });
  try {
    const { tokens } = await connect(rooms, 'sam@example.com');
    const client = await mcpClient(rooms, tokens.access_token);
    expect(await script(client, 'return await workbooks.list();')).toEqual({ result: [] });
    const made = await makeFile(client, 'Budget', [[2], ['=A1*3']]);
    expect(
      await script(client, 'return (await workbooks.list()).map((f) => [f.name, f.tabs]);'),
    ).toEqual({
      result: [['Budget', [{ name: 'Sheet1', kind: 'sheet' }]]],
    });
    expect(
      await script(
        client,
        `return (await workbooks.open(${JSON.stringify(made)})).range('Sheet1!A1:A2').values;`,
      ),
    ).toMatchObject({ result: [[2], [6]] });
    const copy = await script(
      client,
      `const copy = await workbooks.duplicate(${JSON.stringify(made)}, { name: 'Copy' });\nreturn copy.range('Sheet1!A2').values;`,
    );
    expect(copy).toMatchObject({ result: [[6]], workbooks: [{ change: null }] });
  } finally {
    await rooms.dispose();
  }
});

// The SDK's client (packages/sdk/src/client.js) as it runs for agents: in QuickJS, not Node.
describe("the SDK's client, in QuickJS", () => {
  const SALES = [
    ['Region', 'Q1', 'Q2'],
    ['EU', 1200, 1500],
    ['US', 2000, 1800],
  ];

  test('handles, setters, classes, toJSON, help, describe, tables, charts and formats', async () => {
    const sales = await makeFile(agent, 'Sales', SALES);
    const { result, logs, workbooks } = await script(
      agent,
      `const wb = await workbooks.open(${JSON.stringify(sales)});
       const data = wb.sheet('Sheet1');
       const tries = {};
       try { data.range('A1').getValues(); } catch (e) { tries.method = e.message; }
       try { data.rnage('A1'); } catch (e) { tries.typo = e.message; }
       try { const r = data.range('A1'); r.valeus = [[1]]; } catch (e) { tries.set = e.message; }
       data.range('D1').values = [['Total']];
       data.range('D2:D3').formulas = '=B2+C2';
       data.range('B2:D3').numberFormat = '#,##0';
       data.range('A1:D1').setFormat({ bold: true, fill: '#DDEBF7' });
       const table = data.addTable('A1:D3', { name: 'Sales', style: 'Medium 2' });
       const chart = data.addChart({ type: 'column', data: 'A1:C3', title: 'By quarter', at: 'F2' });
       class Report {
         #rows;
         constructor(rows) { this.#rows = rows; }
         get best() { return this.#rows.reduce((a, b) => (b.Total > a.Total ? b : a)); }
       }
       const report = new Report(table.rows);
       console.log(data.range('D2'));
       return {
         tries,
         best: report.best,
         range: data.range('D2:D3'),
         text: data.range('D2:D3').text,
         formats: data.range('A1').formats,
         table,
         chart,
         headers: table.headers,
         help: help().length > 100 && help('Range.setFormat').includes('setFormat'),
         map: wb.describe().tabs[0],
       };`,
    );
    const r = result as Record<string, unknown>;
    expect(r['tries']).toEqual({
      method: 'Range has no getValues. Did you mean values (a property)?',
      typo: expect.stringContaining('Sheet has no rnage. Did you mean range(…)?'),
      set: expect.stringContaining('Range has no valeus to set. Did you mean values'),
    });
    expect(r['best']).toEqual({ Region: 'US', Q1: 2000, Q2: 1800, Total: 3800 });
    expect(r['range']).toMatchObject({ address: 'Sheet1!D2:D3' });
    expect(r['text']).toEqual([['2,700'], ['3,800']]);
    expect(r['formats']).toEqual([[expect.objectContaining({ bold: true, fill: '#ddebf7' })]]);
    expect(r['table']).toMatchObject({ name: 'Sales' });
    expect(r['chart']).toMatchObject({ type: 'column', title: 'By quarter', at: 'F2' });
    expect(r['headers']).toEqual(['Region', 'Q1', 'Q2', 'Total']);
    expect(r['help']).toBe(true);
    expect(r['map']).toMatchObject({
      name: 'Sheet1',
      used: 'A1:D3',
      tables: [{ name: 'Sales', address: 'A1:D3' }],
      charts: [{ type: 'column', title: 'By quarter' }],
    });
    expect(logs).toEqual([expect.stringContaining('Sheet1!D2')]);
    expect(workbooks).toEqual([
      { name: 'Sales', link: expect.any(String), change: { placed: true, version: 2 } },
    ]);
  });

  test("an error of the API's, or the engine's, is at the script's line, and sends nothing", async () => {
    const sales = await makeFile(agent, 'Sales', SALES);
    const answer = await run(
      agent,
      `const wb = await workbooks.open(${JSON.stringify(sales)});
       wb.sheet('Sheet1').range('A5').values = [['kept?']];

       wb.sheet('Nope');`,
    );
    expect(answer).toMatchObject({
      isError: true,
      error: { message: expect.stringMatching(/^Error: .*Nope/), line: 4 },
    });
    const engine = await run(
      agent,
      `const wb = await workbooks.open(${JSON.stringify(sales)});
       wb.sheet('Sheet1').delete();`,
    );
    expect(engine).toMatchObject({ isError: true, error: { line: 2 } });
    expect(await placed(sales)).toHaveLength(1);
  });
});

/** A script that opens the Budget file, then does `code` in it (`wb`). */
const inBudget = (code: string) =>
  `const wb = await workbooks.open(${JSON.stringify(file)});\n${code}`;

describe('[AGENTS-DOCS-011] documents, through run', () => {
  test('a script makes a document from Markdown, edits its paragraphs, finds and replaces: one change', async () => {
    const { result, workbooks } = await script(
      agent,
      inBudget(`
        const doc = wb.addDoc('Memo', { markdown: '# Plan\\n\\nShip in March.\\n\\n- Fast\\n- Cheap' });
        doc.paragraph(0).setStyle('Title');
        doc.paragraph(1).appendText(' Then review in March.', { italic: true });
        doc.paragraph(doc.paragraphs[3].id).insertParagraphAfter('Good');
        const [fast] = doc.find('fast');
        fast.setFormat({ bold: true });
        return { replaced: doc.replace('March', 'May', { all: true }), markdown: doc.markdown };`),
    );
    expect(result).toEqual({
      replaced: 2,
      markdown: 'Plan\n\nShip in May. *Then review in May.*\n\n- **Fast**\n- Cheap\n- Good',
    });
    expect(workbooks).toEqual([
      { name: 'Budget', link: link(file), change: { placed: true, version: 2 } },
    ]);
    const changes = await placed();
    expect(changes).toHaveLength(2);
    expect(changes[1]?.ops).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'addTab', kind: 'doc', name: 'Memo' }),
        expect.objectContaining({ type: 'setParagraph', style: 'Title' }),
        expect.objectContaining({ type: 'formatText', marks: { bold: true } }),
      ]),
    );
  });

  test('a later script finds it listed and described, and rewrites it as Markdown, keeping its paragraphs', async () => {
    const { result: made } = await script(
      agent,
      inBudget(`
        const doc = wb.addDoc('Memo', { markdown: '# Plan\\n\\nShip in March.\\n\\nAsk Ada.' });
        return doc.paragraphs.map((p) => p.id);`),
    );
    const { result, workbooks } = await script(
      agent,
      `const [listed] = await workbooks.list({ query: 'budget' });
       const wb = await workbooks.open(listed.id);
       const doc = wb.doc('Memo');
       const described = doc.describe();
       doc.setMarkdown(doc.markdown.replace('March', 'April'));
       return { tabs: listed.tabs, described, ids: doc.paragraphs.map((p) => p.id), text: doc.text };`,
    );
    expect(result).toEqual({
      tabs: [
        { name: 'Sheet1', kind: 'sheet' },
        { name: 'Memo', kind: 'doc' },
      ],
      described: {
        name: 'Memo',
        kind: 'doc',
        hidden: false,
        paragraphs: 3,
        words: 6,
        outline: [{ index: 0, style: 'Heading 1', text: 'Plan' }],
        first: ['# Plan', 'Ship in March.', 'Ask Ada.'],
      },
      ids: made,
      text: 'Plan\nShip in April.\nAsk Ada.',
    });
    expect(workbooks).toEqual([
      { name: 'Budget', link: link(file), change: { placed: true, version: 3 } },
    ]);
    // Only the word changed is sent.
    expect((await placed())[2]?.ops.map((op) => (op as { type: string }).type)).toEqual([
      'deleteText',
      'insertText',
    ]);
  });
});

describe('[AGENTS-FEEDBACK-001] feedback', () => {
  type Kept = { agent: string; agent_name: string; email: string; message: string };
  const kept = async () =>
    (
      await server.db
        .prepare('SELECT agent, agent_name, email, message FROM agent_feedback ORDER BY created_at')
        .all<Kept>()
    ).results;

  test('is kept with the agent and its person, even if the script then throws', async () => {
    const connection = await server.db
      .prepare('SELECT id FROM agent_connections')
      .first<string>('id');
    const answer = await scriptError(
      agent,
      "await feedback('  Range.sort could take a header option.  ');\nthrow new Error('stop');",
    );
    expect(answer.error).toMatchObject({ message: 'Error: stop', line: 2 });
    expect(await kept()).toEqual([
      {
        agent: `agent:${String(connection)}`,
        agent_name: 'Claude (for sam@example.com)',
        email: 'sam@example.com',
        message: 'Range.sort could take a header option.',
      },
    ]);
  });

  test('gives nothing back; an empty, too long or sixth message throws, saying why', async () => {
    expect((await script(agent, "return await feedback('Smooth.');")).result).toBeUndefined();
    expect((await scriptError(agent, "await feedback('  ');")).error?.message).toBe(
      'Error: Give feedback as a string: feedback("…").',
    );
    expect((await scriptError(agent, "await feedback('x'.repeat(5001));")).error?.message).toBe(
      'Error: Feedback is at most 5,000 characters; this is 5,001.',
    );
    const six = await scriptError(agent, "for (let i = 0; i < 6; i++) await feedback('again');");
    expect(six.error?.message).toBe('Error: feedback is sent at most 5 times a script.');
    expect(await kept()).toHaveLength(6);
  });

  test("is invited by run's description and the server's instructions", async () => {
    const { tools } = await agent.listTools();
    expect(tools[0]?.description).toContain("await feedback('…')");
    expect(agent.getInstructions()).toContain('feedback("…")');
  });
});
