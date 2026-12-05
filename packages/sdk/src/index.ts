// The scripts' API (api.d.ts): what an agent's script (the server's `run`) and a page's own
// JavaScript (the app) work with. Its client (handles, run where the script or page runs, as
// text), its host (over the engine), and its help. See AGENTS.md.

import { API, CLIENT } from './generated.ts';

export { API };
export { guide, help } from './help.ts';
export { ScriptHost, type HostOptions, type WorkbookMeta } from './host.ts';
export { checkOperation, OPERATION_TYPES, operationSchema } from './ops.ts';

/**
 * The client, as JavaScript source. Evaluated, it defines `globalThis.__usual`:
 * `scriptGlobals(call)` gives a script's `workbooks` and `help`; `pageWorkbook(call, id)` a
 * page's `workbook`, whose `__changed()` its transport calls after each change.
 */
export const clientSource: string = CLIENT;
