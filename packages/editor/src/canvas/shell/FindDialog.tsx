// Find and Replace (CANVAS-STAGE-028): a floating dialog over the stage, not dimming it. It
// searches the text nodes of visible frames, pages in order and frames in reading order; Find
// Next picks the match's element and flies to it; Replace and Replace All write `setText`.
import type { Op } from '@usual-office/core/canvas';
import { useState } from 'react';

import { RibbonDialog } from '../../editor/ribbon/controls.tsx';
import { openDialog } from '../../editor/ribbon/hosts.tsx';
import type { CanvasSession } from '../session.ts';
import { fitBoxOf } from '../stage/camera.ts';
import { stageOf } from '../stage/controller.ts';
import { DIALOG, Select, type SelectOption } from '../ui/index.ts';
import { isBuiltIn } from '../../extensions/registry.ts';
import { selectionIn } from '../../shadow.ts';

export type FindOptions = {
  query: string;
  within: 'page' | 'canvas';
  matchCase: boolean;
  wholeWords: boolean;
};

/** One match: a span of one text node's data. */
export type FindMatch = {
  page: string;
  frame: string;
  element: string;
  /** The text node's index among the element's child nodes. */
  index: number;
  start: number;
  end: number;
  text: string;
  locked: boolean;
};

const WITHIN: SelectOption<FindOptions['within']>[] = [
  { value: 'page', label: 'Page' },
  { value: 'canvas', label: 'Canvas' },
];

const SKIPPED = new Set(['noscript', 'title', 'textarea', 'script', 'style', 'template']);
const WORD = /[\p{L}\p{N}_]/u;

/** ASCII-only case folding, as the engine's search (CANVAS-AGENT-012). */
function fold(text: string): string {
  return text.replace(/[A-Z]/g, (c) => c.toLowerCase());
}

/** The non-overlapping occurrences of a query in a text. */
export function occurrences(text: string, options: FindOptions): [number, number][] {
  const query = options.matchCase ? options.query : fold(options.query);
  const hay = options.matchCase ? text : fold(text);
  const out: [number, number][] = [];
  if (!query) return out;
  for (let at = hay.indexOf(query); at !== -1; at = hay.indexOf(query, at + query.length)) {
    const end = at + query.length;
    if (options.wholeWords && (WORD.test(text[at - 1] ?? '') || WORD.test(text[end] ?? '')))
      continue;
    out.push([at, end]);
  }
  return out;
}

/** Every match, pages in order and frames in reading order; hidden frames left out. */
export function findMatches(session: CanvasSession, options: FindOptions): FindMatch[] {
  const canvas = session.canvas;
  if (!options.query) return [];
  const pages =
    options.within === 'page'
      ? canvas.pages().filter((p) => p.id === session.view.page)
      : canvas.pages();
  const matches: FindMatch[] = [];
  for (const page of pages) {
    let results;
    try {
      results = canvas.search(options.query, {
        form: 'source',
        in: 'text',
        caseSensitive: options.matchCase,
        page: page.id,
        maxResults: 1000,
      }).results;
    } catch {
      continue;
    }
    const order = canvas.readingOrder(page.id, { hidden: false, standalone: true });
    const frames = new Map(session.mirror.framesOnPage(page.id).map((f) => [f.id, f]));
    for (const frameId of order) {
      const frame = frames.get(frameId);
      if (!frame || frame.hidden) continue;
      const elements = [
        ...new Set(
          results.flatMap((r) =>
            r.frame === frameId && r.where === 'text' && r.element ? [r.element] : [],
          ),
        ),
      ];
      if (elements.length === 0) continue;
      const tree = session.mirror.frameTreeMap(frameId);
      for (const element of elements) {
        const node = tree.get(element);
        if (!node) continue;
        let inBody = node.tag === 'body';
        let skipped = SKIPPED.has(node.tag);
        let cur = node.parent;
        while (cur) {
          const anc = tree.get(cur);
          if (!anc) break;
          if (anc.tag === 'body') inBody = true;
          if (SKIPPED.has(anc.tag)) {
            skipped = true;
            break;
          }
          cur = anc.parent;
        }
        if (!inBody || skipped) continue;
        const locked = frame.locked || node.locked === true;
        canvas.childNodes(frameId, element).forEach((child, index) => {
          if (child.kind !== 'text') return;
          for (const [start, end] of occurrences(child.text, options))
            matches.push({
              page: page.id,
              frame: frameId,
              element,
              index,
              start,
              end,
              text: child.text,
              locked,
            });
        });
      }
    }
  }
  return matches;
}

/** Shows a match: its page, its element picked, the stage flown to its frame. */
export function showMatch(session: CanvasSession, match: FindMatch): void {
  session.showPage(match.page);
  session.pick({ frame: match.frame, elements: [match.element] });
  const frame = session.mirror.frame(match.frame) ?? session.canvas.frame(match.frame);
  stageOf(session).flyTo(fitBoxOf(frame, !frame.standalone));
}

/** Replace All: one `setText` per text node, matches in locked layers left. */
export function replaceAll(
  session: CanvasSession,
  matches: readonly FindMatch[],
  replacement: string,
): { made: number; locked: number } | undefined {
  const nodes = new Map<string, FindMatch[]>();
  let locked = 0;
  for (const m of matches) {
    if (m.locked) {
      locked += 1;
      continue;
    }
    const key = `${m.frame}\u0000${m.element}\u0000${m.index}`;
    nodes.set(key, [...(nodes.get(key) ?? []), m]);
  }
  const ops: Op[] = [];
  let made = 0;
  for (const list of nodes.values()) {
    const [first] = list;
    if (!first) continue;
    let text = first.text;
    for (const m of list.toSorted((a, b) => b.start - a.start)) {
      text = text.slice(0, m.start) + replacement + text.slice(m.end);
      made += 1;
    }
    if (text === '') continue;
    ops.push({
      type: 'setText',
      frame: first.frame,
      element: first.element,
      index: first.index,
      text,
    });
  }
  if (ops.length === 0) return { made: 0, locked };
  return session.apply(ops) ? { made, locked } : undefined;
}

function context(m: FindMatch): string {
  const before = m.text.slice(Math.max(0, m.start - 24), m.start);
  const after = m.text.slice(m.end, m.end + 24);
  return `${before}${m.text.slice(m.start, m.end)}${after}`;
}

function FindDialog({
  session,
  initial,
  start,
  close,
}: {
  session: CanvasSession;
  initial: 'find' | 'replace';
  start: string;
  close: () => void;
}) {
  const [tab, setTab] = useState(initial);
  const [options, setOptions] = useState<FindOptions>({
    query: start,
    within: 'page',
    matchCase: false,
    wholeWords: false,
  });
  const [replacement, setReplacement] = useState('');
  const [current, setCurrent] = useState(-1);
  const [all, setAll] = useState<FindMatch[]>();
  const [message, setMessage] = useState<string>();
  const change = (next: Partial<FindOptions>) => {
    setOptions((o) => ({ ...o, ...next }));
    setCurrent(-1);
    setAll(undefined);
    setMessage(undefined);
  };
  const matches = () => findMatches(session, options);

  function step(by: 1 | -1) {
    const list = matches();
    const next =
      current < 0 ? (by === 1 ? 0 : list.length - 1) : (current + by + list.length) % list.length;
    const match = list[next];
    if (!match) {
      setMessage('No results');
      return;
    }
    setCurrent(next);
    setMessage(`${next + 1} of ${list.length} results`);
    showMatch(session, match);
  }

  function replaceOne() {
    const list = matches();
    const m = list[current] ?? list[0];
    if (!m) {
      setMessage('No results');
      return;
    }
    if (m.locked) {
      step(1);
      return;
    }
    const text = m.text.slice(0, m.start) + replacement + m.text.slice(m.end);
    if (text !== '')
      session.apply({ type: 'setText', frame: m.frame, element: m.element, index: m.index, text });
    const after = matches();
    const next = Math.min(Math.max(0, list.indexOf(m)), after.length - 1);
    const shown = after[next];
    if (!shown) {
      setCurrent(-1);
      setMessage('No results');
      return;
    }
    setCurrent(next);
    setMessage(`${next + 1} of ${after.length} results`);
    showMatch(session, shown);
  }

  function replaceEvery() {
    const done = replaceAll(session, matches(), replacement);
    if (!done) return;
    setMessage(
      `All done. We made ${done.made} replacements.` +
        (done.locked > 0 ? ` ${done.locked} were in locked layers.` : ''),
    );
    setCurrent(-1);
    setAll(undefined);
  }

  const pages = new Map(session.canvas.pages().map((p) => [p.id, p.name]));
  return (
    <RibbonDialog
      title="Find and Replace"
      close={close}
      modeless
      className={`${DIALOG} cv-find`}
      submit={() => step(1)}
    >
      <div className="cv-find-tabs" role="tablist" aria-label="Find and Replace">
        {(['find', 'replace'] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            className="cv-tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
          >
            {t === 'find' ? 'Find' : 'Replace'}
          </button>
        ))}
      </div>
      <div className="ribbon-dialog-fields cv-find-fields">
        <label>
          <span>Find what</span>
          <input
            data-dialog-initial
            value={options.query}
            spellCheck={false}
            onChange={(e) => change({ query: e.currentTarget.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && e.shiftKey) {
                e.preventDefault();
                step(-1);
              }
            }}
          />
        </label>
        {tab === 'replace' ? (
          <label>
            <span>Replace with</span>
            <input
              value={replacement}
              spellCheck={false}
              onChange={(e) => setReplacement(e.currentTarget.value)}
            />
          </label>
        ) : null}
        <div className="cv-find-row">
          <span>Within</span>
          <Select
            title="Within"
            value={options.within}
            options={WITHIN}
            onChange={(within) => change({ within })}
          />
        </div>
        <label className="cv-check">
          <input
            type="checkbox"
            checked={options.matchCase}
            onChange={(e) => change({ matchCase: e.currentTarget.checked })}
          />
          Match case
        </label>
        <label className="cv-check">
          <input
            type="checkbox"
            checked={options.wholeWords}
            onChange={(e) => change({ wholeWords: e.currentTarget.checked })}
          />
          Whole words only
        </label>
      </div>
      {message ? (
        <p className="cv-find-message" role="status">
          {message}
        </p>
      ) : null}
      {all ? (
        <ul className="cv-find-all" aria-label="Results">
          {all.map((m, i) => (
            <li key={i}>
              <button
                type="button"
                onClick={() => {
                  setCurrent(i);
                  showMatch(session, m);
                }}
              >
                <span>{pages.get(m.page)}</span>
                <span>{session.mirror.frame(m.frame)?.name ?? ''}</span>
                <span>{context(m)}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="cv-find-buttons">
        <button type="button" onClick={() => step(-1)}>
          Find Previous
        </button>
        <button type="button" className="primary" onClick={() => step(1)}>
          Find Next
        </button>
        <button
          type="button"
          onClick={() => {
            const list = matches();
            setAll(list);
            setMessage(list.length === 0 ? 'No results' : `${list.length} results`);
          }}
        >
          Find All
        </button>
        {tab === 'replace' ? (
          <>
            <button type="button" disabled={session.viewing} onClick={replaceOne}>
              Replace
            </button>
            <button type="button" disabled={session.viewing} onClick={replaceEvery}>
              Replace All
            </button>
          </>
        ) : null}
      </div>
    </RibbonDialog>
  );
}

/** Find and Replace: none while a host replaces the built-in Find (extensions/builtIns.ts). */
export function openFind(session: CanvasSession, tab: 'find' | 'replace'): void {
  if (!isBuiltIn(session.editor, 'usual-office.find')) return;
  // Opened with text selected in a frame, it searches for that text.
  const start = selectionIn(session.editor.root.current)?.toString().trim().slice(0, 1000) ?? '';
  openDialog(
    (close) => <FindDialog session={session} initial={tab} start={start} close={close} />,
    session.editor,
  );
}
