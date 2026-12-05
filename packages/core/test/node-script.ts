// A Node program using the engine, as a server or an agent's tool would: run by
// `envelope.test.ts` in a Node of its own, outside the tests' setup.
import { engineVersion, loadCoreNode, Workbook } from '../src/node.ts';

loadCoreNode();
const book = Workbook.create();
book.applyEnvelope({
  id: 'node-1',
  device: 'node',
  count: 0,
  time: { unixMs: 0, utcOffsetMinutes: 0 },
  author: { id: 'script', name: 'Script' },
  engine: engineVersion(),
  ops: [
    { type: 'setCell', sheet: 'sheet-1', row: 0, col: 0, input: '40' },
    { type: 'setCell', sheet: 'sheet-1', row: 0, col: 1, input: '=A1+2' },
  ],
});
const [, cell] = book.cells('sheet-1');
process.stdout.write(`${JSON.stringify({ display: cell?.display, version: engineVersion() })}\n`);
book.free();
