// The frame runtime script each frame's iframe runs (CANVAS-EDIT-001). The frame editing code
// (`../runtime/`) provides the real one with `setFrameRuntime`; until it does, a stub that only
// connects and renders is used.

/**
 * The stub, as the render form's runtime slot holds it (a `<script>` element): posts `uo:ready`, adopts the first port, and on `uo:render` replaces the document's
 * head and body (without running scripts again). Every other request is answered `null`.
 */
const STUB = `<script data-uo-runtime>(() => {
  let port;
  addEventListener('message', (event) => {
    if (port || event.source !== parent || !event.data || event.data.type !== 'uo:port') return;
    port = event.ports[0];
    if (!port) return;
    port.onmessage = (e) => {
      const m = e.data || {};
      if (m.type === 'uo:render') {
        try {
          const doc = new DOMParser().parseFromString(String(m.html), 'text/html');
          document.head.replaceChildren(...[...doc.head.childNodes].map((n) => document.importNode(n, true)));
          document.body.replaceWith(document.importNode(doc.body, true));
        } catch {}
      }
      if (typeof m.reqId === 'number')
        port.postMessage({ type: m.type + '-result', reqId: m.reqId, result: m.type === 'uo:render' ? { applied: true } : m.type === 'uo:settle' ? {} : null });
    };
  }, true);
  const ready = () => parent.postMessage({ type: 'uo:ready' }, '*');
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready, { once: true });
  else ready();
})();</script>`;

let runtime = STUB;
const listeners = new Set<() => void>();

/** Sets the script frames run (the frame editing code calls this once, at load). */
export function setFrameRuntime(script: string): void {
  runtime = script;
  for (const listener of listeners) listener();
}

/** The script frames run now. */
export function frameRuntime(): string {
  return runtime;
}

/** Whether the stub is in use. */
export function isStubRuntime(): boolean {
  return runtime === STUB;
}

export function onFrameRuntime(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
