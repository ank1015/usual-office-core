// The `run` tool (decisions 0025, 0027): an agent's script, run in QuickJS (src/mcp/sandbox.ts)
// against the scripts' API (the SDK's handles and host), with the workbooks it opens loaded whole
// into this Worker's engine. What it changes in each is kept by the host as operations, and sent
// when the script ends, as one envelope per workbook credited to the agent (decision 0009); a
// script that throws, or stops at a limit, sends nothing, and makes no file.
//
// `workbooks.*` and `page.preview` are done here: who may open what is `WorkbookAccess`'s, as
// for every tool.

import { engineVersion, type Envelope, type Range, Workbook } from '@usual-office/core';

import { sha256Hex } from '../crypto.ts';
import { makeRenderKey } from '../render/keys.ts';
import { MAX_CHANGE_BYTES } from '../rooms/limits.ts';
import type { OpenWorkbook, WorkbookAccess } from './access.ts';
import { type Actor, authorOf, deviceOf, nextCount } from './actor.ts';
import { FEEDBACK_PER_RUN, keepFeedback } from './feedback.ts';
import { newQuickJS } from './quickjs.ts';
import { runScript } from './sandbox.ts';
import { submitScriptChange } from './submit.ts';
import { clientSource, ScriptHost, type WorkbookMeta } from '@usual-office/sdk';

/** The most workbooks one run opens, makes or copies. */
export const MAX_WORKBOOKS = 5;
/** The longest name of a file, as the files API takes. */
const MAX_NAME = 255;
/** The most files `list` reads the tabs of (each is its room's): the most recently changed. */
export const MAX_LISTED_TABS = 20;

/** The top-left cell: where an agent that opened a file is shown, before it changes anything. */
const ORIGIN: Range = { startRow: 0, startCol: 0, endRow: 0, endCol: 0 };

type Result = { content: { type: 'text'; text: string }[]; isError?: boolean };

/** A workbook the script opened, or made (`made`: the file is made once the script ends). */
type Held = {
  meta: WorkbookMeta;
  workbook: Workbook;
  /** The version it was read at. Used with the saved file to move its edits past later changes. */
  version: number;
  baseFile: string;
  open?: OpenWorkbook;
  made?: { name: string; content?: string };
};

type Change = { placed: true; version: number } | { refused: string } | null;

export type RunDeps = {
  db: D1Database;
  access: WorkbookAccess;
  actor: Actor;
  /** The app's address, which links to files are on. */
  origin: string;
};

/** The app's address of a file. */
export function linkOf(origin: string, id: string): string {
  return `${origin}/#/sheet/${encodeURIComponent(id)}`;
}

/**
 * A file named by its ID or by a link to it: the app's address of a file
 * (`…/#/sheet/<id>`, `…/#/file/<id>`), or a share link (`…/#/link/<token>`), whose file is
 * opened only if the agent may open it anyway.
 */
async function fileNamed(db: D1Database, idOrLink: string): Promise<string | undefined> {
  const given = idOrLink.trim();
  const route = /#\/(sheet|file|link)\/([^/?#\s]+)/.exec(given);
  if (route?.[2] !== undefined) {
    const part = decodeURIComponent(route[2]);
    if (route[1] !== 'link') return part;
    const row = await db
      .prepare('SELECT file_id FROM links WHERE token_hash = ?1 AND enabled = 1')
      .bind(await sha256Hex(part))
      .first<string>('file_id');
    return row ?? undefined;
  }
  return /^[\w-]+$/.test(given) ? given : undefined;
}

function nameOf(options: unknown): string {
  const name = (options as { name?: unknown } | undefined)?.name;
  if (typeof name !== 'string' || name.trim() === '' || name.trim().length > MAX_NAME) {
    throw new Error(`Give the new file a name: { name: "…" }, at most ${MAX_NAME} characters.`);
  }
  return name.trim();
}

function notFound(idOrLink: string): Error {
  return new Error(
    `There is no file "${idOrLink}" that this agent may open. workbooks.list() gives those it may.`,
  );
}

/** Runs an agent's script, and gives its answer. */
export async function runTool(deps: RunDeps, script: string): Promise<Result> {
  const { db, access, actor, origin } = deps;
  const started = Date.now();
  const host = new ScriptHost({
    mode: 'script',
    author: authorOf(actor),
    now: () => started,
    newId: () => crypto.randomUUID(),
  });
  /** Each workbook the script has, by file ID: undefined once the run ended before it loaded. */
  const held = new Map<string, Promise<Held | undefined>>();
  let over = false;
  let feedbackSent = 0;

  /** What the script is given of a workbook. */
  async function metaOf(pending: Promise<Held | undefined>): Promise<WorkbookMeta> {
    const one = await pending;
    if (one === undefined) throw new Error('The script has ended.');
    return one.meta;
  }

  /** Keeps a workbook for the script, at most MAX_WORKBOOKS, each once. */
  function hold(id: string, load: () => Promise<Held>): Promise<WorkbookMeta> {
    let pending = held.get(id);
    if (pending === undefined) {
      if (held.size >= MAX_WORKBOOKS) {
        throw new Error(
          `A script opens at most ${MAX_WORKBOOKS} workbooks: work on the others in another run.`,
        );
      }
      pending = load().then((one) => {
        // The script was stopped while this loaded: nothing to give it to.
        if (over) {
          one.workbook.free();
          return undefined;
        }
        host.attach(one.meta, one.workbook);
        return one;
      });
      held.set(id, pending);
      // A load that failed may be tried again.
      pending.catch(() => held.delete(id));
    }
    return metaOf(pending);
  }

  /** The file an ID or link names: its ID, or the script is told there is none. */
  async function named(idOrLink: unknown): Promise<string> {
    if (typeof idOrLink !== 'string') throw new Error("Give a file's ID or link.");
    const id = await fileNamed(db, idOrLink);
    if (id === undefined) throw notFound(idOrLink);
    return id;
  }

  async function opened(idOrLink: unknown): Promise<OpenWorkbook> {
    const found = await access.open(actor, await named(idOrLink));
    if (found === undefined) throw notFound(String(idOrLink));
    return found;
  }

  function refuseMaking(what: string) {
    if (actor.kind === 'link') {
      throw new Error(
        `This agent has a link to one file: it cannot ${what}. Work in that file, or ask the person for a connection to their account.`,
      );
    }
  }

  const methods: Record<string, (args: unknown[]) => Promise<unknown>> = {
    async 'workbooks.list'([options]) {
      const query = (options as { query?: unknown } | undefined)?.query;
      const wanted = typeof query === 'string' ? query.trim().toLowerCase() : '';
      const files = (await access.list(actor)).filter((file) =>
        file.name.toLowerCase().includes(wanted),
      );
      return Promise.all(
        files.map(async (file, index) => ({
          id: file.id,
          name: file.name,
          link: linkOf(origin, file.id),
          changed: new Date(file.updatedAt).toISOString(),
          // Past the first, a file's tabs are what opening it shows.
          ...(index < MAX_LISTED_TABS ? { tabs: await access.tabs(file.id) } : {}),
          access: file.role,
        })),
      );
    },

    async 'workbooks.open'([idOrLink]) {
      // Already the script's: one it opened, or made (whose file is made when it ends).
      const kept = held.get(await named(idOrLink));
      if (kept !== undefined) return metaOf(kept);
      const found = await opened(idOrLink);
      return hold(found.file.id, async () => {
        const read = found.read((book, version) => ({
          baseFile: book.toJson(),
          version,
          first: (book.sheets().find((tab) => !tab.hidden) ?? book.sheets()[0])?.id,
        }));
        const { baseFile, version, first } = await read;
        // Those with the file open see the agent in it, at the top of its first tab.
        if (first !== undefined) await found.readAt(first, [ORIGIN]);
        return {
          meta: {
            id: found.file.id,
            name: found.file.name,
            link: linkOf(origin, found.file.id),
            access: found.file.role,
          },
          workbook: Workbook.fromJson(baseFile),
          baseFile,
          version,
          open: found,
        };
      });
    },

    async 'workbooks.create'([options]) {
      refuseMaking('make files');
      const name = nameOf(options);
      const id = crypto.randomUUID();
      return hold(id, () => {
        const workbook = Workbook.create();
        return Promise.resolve({
          meta: { id, name, link: linkOf(origin, id), access: 'edit' as const },
          workbook,
          baseFile: workbook.toJson(),
          version: 0,
          made: { name },
        });
      });
    },

    async 'workbooks.duplicate'([idOrLink, options]) {
      refuseMaking('make copies of files');
      const name = nameOf(options);
      const source = await opened(idOrLink);
      const id = crypto.randomUUID();
      return hold(id, async () => {
        // The file as it is placed now: not what this script changed in it.
        const content = await source.read((book) => book.toJson());
        return {
          meta: { id, name, link: linkOf(origin, id), access: 'edit' as const },
          workbook: Workbook.fromJson(content),
          baseFile: content,
          version: 0,
          made: { name, content },
        };
      });
    },

    // What the agent tells the people who make Usual Office: kept at once, whatever the script
    // does after (src/mcp/feedback.ts).
    async feedback([message]) {
      if (feedbackSent >= FEEDBACK_PER_RUN) {
        throw new Error(`feedback is sent at most ${FEEDBACK_PER_RUN} times a script.`);
      }
      feedbackSent++;
      await keepFeedback(db, actor, message);
    },

    // A preview link: a key to the page alone, for an hour, which the app's render view opens
    // (src/render). Kept with the agent, whose access is checked again at every load.
    async 'page.preview'([ref]) {
      const { wb, tab } = (ref ?? {}) as { wb?: unknown; tab?: unknown };
      if (typeof wb !== 'string' || typeof tab !== 'string') throw new Error('Give a page.');
      const one = await held.get(wb);
      if (one === undefined) {
        throw new Error(
          `The workbook "${wb}" is not open here: open it with workbooks.open first.`,
        );
      }
      if (one.made !== undefined) {
        throw new Error(
          `The file "${one.meta.name}" is made when this script ends: make its preview in the next run.`,
        );
      }
      // Still allowed to read it, as when it was opened.
      if ((await access.open(actor, wb)) === undefined) throw notFound(wb);
      // A page in the script's copy: one it added is there once the script ends.
      const page = one.workbook.sheets().find((t) => t.id === tab);
      if (page?.kind !== 'html') {
        throw new Error(
          page === undefined
            ? 'The page is not in the workbook any more.'
            : `"${page.name}" is a sheet, not an HTML page.`,
        );
      }
      const { key, expires } = await makeRenderKey(db, { file: wb, page: tab }, deviceOf(actor));
      return {
        url: `${origin}/#/render/${encodeURIComponent(key)}`,
        expires: new Date(expires).toISOString(),
      };
    },
  };

  let outcome;
  try {
    outcome = await runScript(
      script,
      clientSource,
      {
        call: (method, args) => host.call(method, args),
        async: new Set(Object.keys(methods)),
        callAsync: (method, args) => {
          const run = methods[method];
          if (run === undefined) return Promise.reject(new Error(`There is no ${method}.`));
          return run(args);
        },
      },
      newQuickJS,
    );
  } finally {
    over = true;
  }

  const loaded: Held[] = [];
  for (const pending of held.values()) {
    try {
      const one = await pending;
      if (one !== undefined) loaded.push(one);
    } catch {
      // It failed to load: the script was told, and has nothing of it.
    }
  }
  try {
    const body: Record<string, unknown> = {};
    if (!outcome.ok) {
      body['error'] = outcome.error;
    } else if (outcome.result !== undefined) {
      body['result'] = JSON.parse(outcome.result) as unknown;
    }
    if (outcome.logs.length > 0) body['logs'] = outcome.logs;
    if (outcome.cut.length > 0) body['cut'] = outcome.cut;
    if (outcome.ok && loaded.length > 0) {
      const workbooks = [];
      // Those it made, changed or left errors in: one it only read has nothing to say.
      for (const one of loaded) {
        const sent = await send(deps, host, one);
        if (one.made !== undefined || sent.change !== null || 'errorsAdded' in sent)
          workbooks.push(sent);
      }
      if (workbooks.length > 0) body['workbooks'] = workbooks;
    }
    return {
      content: [{ type: 'text', text: JSON.stringify(body) }],
      ...(outcome.ok ? {} : { isError: true }),
    };
  } finally {
    for (const one of loaded) one.workbook.free();
  }
}

/** Sends what the script changed in one workbook, making its file first if the script made it. */
async function send(deps: RunDeps, host: ScriptHost, one: Held) {
  const { meta } = one;
  const ops = host.ops(meta.id);
  const errorsAdded = host.errorsAdded(meta.id);
  let change: Change = null;
  try {
    let target = one.open;
    if (one.made !== undefined) {
      await deps.access.create(deps.actor, one.made.name, {
        id: meta.id,
        ...(one.made.content === undefined ? {} : { content: one.made.content }),
      });
      target = await deps.access.open(deps.actor, meta.id);
    }
    if (ops.length > 0 && target !== undefined) {
      const envelope: Envelope = {
        id: crypto.randomUUID(),
        device: deviceOf(deps.actor),
        count: await nextCount(deps.db, deps.actor),
        // An agent has no time zone of its own: TODAY() and NOW() see UTC.
        time: { unixMs: Date.now(), utcOffsetMinutes: 0 },
        author: authorOf(deps.actor),
        engine: engineVersion(),
        ops,
      };
      const submitted = await submitScriptChange(target, envelope, one.version, one.baseFile);
      change = submitted.placed
        ? { placed: true, version: submitted.seq }
        : {
            refused:
              submitted.code === 'change_too_large'
                ? `The change is over ${MAX_CHANGE_BYTES / (1024 * 1024)} MB, too large to send as one: nothing was changed. Split the work across runs.`
                : `${submitted.message} [${submitted.code}]: nothing was changed.`,
          };
    }
  } catch (error) {
    // Its room was not reached (RoomsUnavailable), or its file not made: said, not dropped.
    if (!(error instanceof Error)) throw error;
    change = { refused: `${error.message} Nothing was changed.` };
  }
  return {
    name: meta.name,
    link: meta.link,
    change,
    ...(errorsAdded.length > 0 ? { errorsAdded } : {}),
  };
}
