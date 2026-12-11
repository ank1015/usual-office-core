// Printing waits for the frames (CANVAS-IO-006, -010): each printed frame's document says when it
// has loaded, its fonts and pictures included, so Print never hands the browser a blank page. A
// frame that has not said so within PRINT_WAIT is named in an error.

import { useEffect, useState } from 'react';

/** How long the frames may take to load before printing is offered anyway, with an error. */
export const PRINT_WAIT = 15_000;

const READY = 'uo:print-ready';

/**
 * The first script of a printed frame: after `load`, `document.fonts.ready` and every picture, it
 * posts `uo:print-ready` to the page (after a timer: animation frames do not run in an iframe off
 * screen). The printed copy is laid out off screen, not hidden, so its fonts and pictures load.
 */
const SCRIPT = `<script>(function () {
  function done() { parent.postMessage({ type: '${READY}' }, '*'); }
  function pictures() {
    return Promise.all(Array.prototype.filter.call(document.images, function (i) { return !i.complete; })
      .map(function (i) { return new Promise(function (r) { i.addEventListener('load', r); i.addEventListener('error', r); }); }));
  }
  function wait() {
    (document.fonts ? document.fonts.ready : Promise.resolve()).then(pictures)
      .then(function () { return document.fonts ? document.fonts.ready : null; })
      .then(function () { setTimeout(done, 50); }, done);
  }
  if (document.readyState === 'complete') wait(); else addEventListener('load', wait);
})();</script>`;

/** A frame's render form that says when it is ready to print. */
export function printableHtml(html: string): string {
  const head = /<head[^>]*>/i.exec(html);
  if (head)
    return (
      html.slice(0, head.index + head[0].length) + SCRIPT + html.slice(head.index + head[0].length)
    );
  return SCRIPT + html;
}

export type PrintState = { ready: boolean; late: number };

/**
 * Whether every frame iframe inside `root` has said it is ready. `key` names the set of pages:
 * a new one starts the wait again. After PRINT_WAIT, `ready` with the number still `late`.
 */
export function usePrintReady(root: HTMLElement | null, key: string): PrintState {
  const [state, setState] = useState<{ key: string; ready: boolean; late: number }>({
    key: '',
    ready: false,
    late: 0,
  });
  useEffect(() => {
    if (!root) return;
    const done = new Set<Window>();
    let over = false;
    const check = () => {
      const frames = [...root.querySelectorAll('iframe')];
      const waiting = frames.filter((f) => !f.contentWindow || !done.has(f.contentWindow)).length;
      if (waiting === 0) setState({ key, ready: true, late: 0 });
      else if (over) setState({ key, ready: true, late: waiting });
      return waiting === 0;
    };
    const onMessage = (e: MessageEvent) => {
      const data = e.data as { type?: unknown } | null;
      if (data?.type !== READY || !e.source) return;
      done.add(e.source as Window);
      check();
    };
    addEventListener('message', onMessage);
    // Pages without frames are ready at once.
    const first = setTimeout(check);
    const timer = setTimeout(() => {
      over = true;
      check();
    }, PRINT_WAIT);
    return () => {
      removeEventListener('message', onMessage);
      clearTimeout(first);
      clearTimeout(timer);
    };
  }, [root, key]);
  return state.key === key ? { ready: state.ready, late: state.late } : { ready: false, late: 0 };
}

/** The error shown when frames were still loading when the wait ended. */
export const lateFrames = (n: number) =>
  n === 1
    ? "1 frame didn't finish loading and may print blank."
    : `${n} frames didn't finish loading and may print blank.`;
