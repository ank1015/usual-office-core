// The MCP tool (decision 0027): `run`, which runs an agent's script against the scripts' API
// (src/mcp/run.ts). Who may open which file is `WorkbookAccess`'s; every change is one envelope
// per workbook, credited to the agent for its person (src/mcp/actor.ts).

import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';

import type { Actor } from './actor.ts';
import type { WorkbookAccess } from './access.ts';
import { runTool } from './run.ts';
import { LIMITS } from './sandbox.ts';
import { guide } from '@usual-office/sdk';

/** The tools, for an agent acting as `actor`; `origin` is the app's address, for its links. */
export function mcpServer(
  db: D1Database,
  access: WorkbookAccess,
  actor: Actor,
  origin = '',
): McpServer {
  const server = new McpServer(
    { name: 'usual-office', title: 'Usual Office', version: '1.0.0' },
    {
      instructions:
        'Workbooks in Usual Office, a spreadsheet app like Excel: sheets of cells, HTML pages, and documents of text as in Word. Work in them by running a script with run (help() in a script gives the API). To see a page as people do, make a preview link in a script (await page.preview()) and open it in a browser. Your changes are shown live to people who have the file open, credited to you for the person you act for. Usual Office is new, and we are working hard to get it right: if something goes wrong, could be easier or smoother, or a feature is missing, you can tell us with feedback("…") in a script. You don\'t have to, but we appreciate it a lot.',
    },
  );

  server.registerTool(
    'run',
    {
      title: 'Run a script',
      description: guide('run'),
      inputSchema: z.object({
        script: z
          .string()
          .describe(
            `JavaScript: the body of an async function (await and return at its top). At most ${LIMITS.scriptChars.toLocaleString('en')} characters.`,
          ),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    (async ({ script }: { script: string }) =>
      runTool({ db, access, actor, origin }, script)) as never,
  );

  return server;
}
