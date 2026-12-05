// A page alone, as a preview link opens it (`page.preview()` in an agent's script,
// `#/render/<key>`): the workbook the key shows, read from the server (GET /api/render/<key>) as
// it is now, at every load, opened in memory and never saved, and its page in the frame the
// editor shows it in (`PageFrame`: the same policy, allowed sites and bridge), across the whole
// window, with nothing else. Its changes are all refused. It says when the page has settled, and
// what went wrong, in `window.usualRender` (`@usual-office/core/render`), for whatever drives the
// browser to read.

import { type Page, Workbook } from '@usual-office/core';
import {
  MAX_RENDER_ERRORS,
  RENDER_SIGNAL,
  RENDER_WAIT_MS,
  type RenderError,
  type RenderSignal,
} from '@usual-office/core/render';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { type Editor, EditorContext, useEditorState } from '../sheet/editor.tsx';
import { PageFrame } from '../sheet/page/PageFrame.tsx';
import type { PageReport } from '../sheet/page/pageReport.ts';
import './render.css';

declare global {
  interface Window {
    [RENDER_SIGNAL]?: RenderSignal;
  }
}

type Opened = { workbook: Workbook; page: string };

/** Says it, and keeps saying it: errors may come after the page settled. */
function signal(value: RenderSignal) {
  window[RENDER_SIGNAL] = value;
}

/** A key that is none, past its hour, or whose agent may no longer open the file: the API's 404. */
const NOT_VALID = "This preview link has expired or isn't valid.";

/** Why the page cannot be shown, from the API's answer. */
async function failureOf(response: Response): Promise<string> {
  if (response.status === 404) return NOT_VALID;
  const body = (await response.json().catch(() => ({}))) as { error?: string };
  return `The server answered ${response.status}${body.error === undefined ? '' : ` (${body.error})`}.`;
}

export function RenderView({ renderKey }: { renderKey: string }) {
  const [opened, setOpened] = useState<Opened>();
  const [failed, setFailed] = useState<string>();

  useEffect(() => {
    let live = true;
    let workbook: Workbook | undefined;
    void (async () => {
      let message: string;
      try {
        const response = await fetch(`/api/render/${encodeURIComponent(renderKey)}`, {
          cache: 'no-store',
        });
        if (response.ok) {
          const body = (await response.json()) as { page: string; file: string };
          if (!live) return;
          workbook = Workbook.fromJson(body.file);
          setOpened({ workbook, page: body.page });
          return;
        }
        message = await failureOf(response);
      } catch (error) {
        message = `The page could not be read: ${error instanceof Error ? error.message : String(error)}`;
      }
      if (!live) return;
      setFailed(message);
      signal({
        height: window.innerHeight,
        errors: [{ source: 'render', message }],
        timedOut: false,
        failed: message,
      });
    })();
    return () => {
      live = false;
      workbook?.free();
    };
  }, [renderKey]);

  if (failed !== undefined) {
    return (
      <main className="render-view" aria-label="Page">
        <p role="alert" className="render-failed">
          {failed}
        </p>
      </main>
    );
  }
  if (opened === undefined) return null;
  return <RenderPage workbook={opened.workbook} page={opened.page} />;
}

const refuse = () => false;
const nothing = () => {};
const unsaved = { onChange: nothing };

/** The same problem said again (a script failing in a loop) is said once. */
function keyOf(error: RenderError): string {
  return `${error.source}\n${error.url ?? ''}\n${error.message}`;
}

const MISSING = 'The page is not in the workbook any more.';

function readPage(workbook: Workbook, page: string): Page | undefined {
  try {
    return workbook.page(page);
  } catch {
    // Not a page (any more): said below.
    return undefined;
  }
}

function RenderPage({ workbook, page: id }: { workbook: Workbook; page: string }) {
  const state = useEditorState(workbook, unsaved);
  const editor: Editor = {
    ...state,
    apply: refuse,
    undo: nothing,
    redo: nothing,
    restore: nothing,
    canUndo: false,
    canRedo: false,
  };
  const tab = state.sheets.find((s) => s.id === id);
  const page = useMemo(() => readPage(workbook, id), [workbook, id]);
  const missing = tab === undefined || page === undefined;

  const report = useRef({
    errors: [] as RenderError[],
    seen: new Set<string>(),
    height: 0,
    told: false,
    timedOut: false,
  });
  const tell = useCallback(() => {
    const now = report.current;
    if (!now.told) return;
    // A request the policy refused also fails to load, or to fetch: said once, as refused.
    const refused = new Set(now.errors.filter((e) => e.source === 'policy').map((e) => e.url));
    signal({
      height: Math.max(now.height, window.innerHeight),
      errors: now.errors.filter(
        (e) => !((e.source === 'load' || e.source === 'network') && refused.has(e.url)),
      ),
      timedOut: now.timedOut,
    });
  }, []);
  const onReport = useCallback(
    (message: PageReport) => {
      const now = report.current;
      if (message.kind === 'error') {
        const error: RenderError = {
          source: message.source ?? 'script',
          message: message.message,
          ...(message.url === undefined ? {} : { url: message.url }),
        };
        const key = keyOf(error);
        if (now.seen.has(key) || now.errors.length >= MAX_RENDER_ERRORS) return;
        now.seen.add(key);
        now.errors.push(error);
      } else {
        now.height = message.height;
        if (message.kind === 'settled') now.told = true;
      }
      tell();
    },
    [tell],
  );
  // At most RENDER_WAIT_MS, then it says it stopped waiting.
  useEffect(() => {
    if (missing) {
      signal({
        height: window.innerHeight,
        errors: [{ source: 'render', message: MISSING }],
        timedOut: false,
        failed: MISSING,
      });
      return;
    }
    const timer = setTimeout(() => {
      const now = report.current;
      if (now.told) return;
      now.told = true;
      now.timedOut = true;
      tell();
    }, RENDER_WAIT_MS);
    return () => clearTimeout(timer);
  }, [tell, missing]);

  if (tab === undefined || page === undefined) {
    return (
      <main className="render-view" aria-label="Page">
        <p role="alert" className="render-failed">
          {MISSING}
        </p>
      </main>
    );
  }
  return (
    <EditorContext value={editor}>
      <main className="render-view" aria-label={`Page ${tab.name}`}>
        <PageFrame id={id} title={tab.name} page={page} onReport={onReport} />
      </main>
    </EditorContext>
  );
}
