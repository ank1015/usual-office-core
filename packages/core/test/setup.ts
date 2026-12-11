// The tests run in Node, where `load` reads each engine from its file, as any Node program does.
import { ENGINES, load } from '../src/index.ts';

await load({ engines: [...ENGINES, 'server'] });
