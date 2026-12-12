// The script an export's off-screen frame runs (CANVAS-IO-004 step 2): it waits for the frame to
// settle, then serializes the live document, so what scripts made at load is in the export.
//
// It is the export's part of the frame runtime's `uo:snapshot` (CANVAS-EDIT-003) and speaks the
// same trusted channel (CANVAS-EDIT-002): `uo:ready` to the parent with the runtime's own port,
// `uo:port` back on it, and then `uo:snapshot { reqId, element? }` is answered with `uo:snapshot-result`.
//
// The function is put in the frame as its source text (`EXPORT_RUNTIME`), so it must not refer
// to anything outside itself: no imports, no module names, only its own locals and the frame's
// built-ins.

// oxlint-disable unicorn/consistent-function-scoping -- the function runs in the frame as its own
// text, so it holds its helpers.
export function exportRuntime() {
  const post = MessagePort.prototype.postMessage;
  const call = Reflect.apply;
  const started = performance.now();
  let port: MessagePort | null = null;

  const loaded = new Promise<void>((resolve) => {
    if (document.readyState === 'complete') resolve();
    else addEventListener('load', () => resolve(), { once: true });
  });

  type Unmarked = { element: string; parent?: string | null; index: number };
  function mark(unmarked: Unmarked[]) {
    for (const entry of unmarked) {
      const parent = entry.parent
        ? document.querySelector(`[data-uo-id="${CSS.escape(entry.parent)}"]`)
        : document.documentElement;
      const el = parent?.children[entry.index];
      if (el && !el.hasAttribute('data-uo-id')) el.setAttribute('data-uo-id', entry.element);
    }
  }

  function frames(n: number): Promise<void> {
    return new Promise((resolve) => {
      const step = () => (n-- <= 0 ? resolve() : requestAnimationFrame(step));
      requestAnimationFrame(step);
    });
  }

  function imagesSettled(): Promise<unknown> {
    const waits: Promise<void>[] = [];
    for (const img of document.querySelectorAll('img')) {
      if (img.complete || img.loading === 'lazy') continue;
      waits.push(
        new Promise((resolve) => {
          img.addEventListener('load', () => resolve(), { once: true });
          img.addEventListener('error', () => resolve(), { once: true });
        }),
      );
    }
    return waits.length ? Promise.all(waits).then(imagesSettled) : Promise.resolve();
  }

  /** Load, fonts and two animation frames, within 10 s of the frame's start in all. */
  function settled(): Promise<void> {
    const limit = Math.max(0, 10_000 - (performance.now() - started));
    const work = loaded
      .then(() => document.fonts.ready)
      .then(imagesSettled)
      .then(() => frames(2));
    return Promise.race([work, new Promise<void>((resolve) => setTimeout(resolve, limit))]);
  }

  function rulesText(sheet: CSSStyleSheet): string | null {
    try {
      return Array.from(sheet.cssRules, (rule) => rule.cssText).join('\n');
    } catch {
      return null;
    }
  }

  function snapshot(): string {
    const live = document.documentElement;
    const root = live.cloneNode(true) as HTMLElement;
    const pair = (selector: string) => {
      const a = live.querySelectorAll(selector);
      const b = root.querySelectorAll(selector);
      return Array.from(a, (el, i) => [el, b[i] ?? (el.cloneNode() as Element)] as const);
    };
    for (const [img, clone] of pair('img')) {
      const image = img as HTMLImageElement;
      if (image.currentSrc) clone.setAttribute('src', image.currentSrc);
      clone.removeAttribute('srcset');
      clone.removeAttribute('sizes');
      clone.removeAttribute('loading');
      // The box it was drawn in, kept should its picture not be readable (CANVAS-IO-009).
      const box = image.getBoundingClientRect();
      clone.setAttribute('data-uo-export-size', `${box.width} ${box.height}`);
    }
    for (const source of root.querySelectorAll('picture > source')) source.remove();
    for (const [canvas, clone] of pair('canvas')) {
      const painted = document.createElement('img');
      try {
        painted.setAttribute('src', (canvas as HTMLCanvasElement).toDataURL());
      } catch {
        continue; // a tainted canvas keeps its box, empty
      }
      for (const attr of Array.from(clone.attributes)) painted.setAttribute(attr.name, attr.value);
      const box = canvas.getBoundingClientRect();
      painted.style.width = `${box.width}px`;
      painted.style.height = `${box.height}px`;
      clone.replaceWith(painted);
    }
    for (const [field, clone] of pair('input, textarea, select')) {
      if (field instanceof HTMLInputElement) {
        if (field.type === 'checkbox' || field.type === 'radio') {
          if (field.checked) clone.setAttribute('checked', '');
          else clone.removeAttribute('checked');
        } else if (field.type !== 'file' && field.type !== 'password') {
          clone.setAttribute('value', field.value);
        }
      } else if (field instanceof HTMLTextAreaElement) {
        clone.textContent = field.value;
      } else if (field instanceof HTMLSelectElement) {
        const options = clone.querySelectorAll('option');
        Array.from(field.options).forEach((option, i) => {
          if (option.selected) options[i]?.setAttribute('selected', '');
          else options[i]?.removeAttribute('selected');
        });
      }
    }
    // Every stylesheet as the CSSOM holds it, so rules a script inserted are kept.
    const styles = Array.from(live.querySelectorAll('style'));
    const styleClones = root.querySelectorAll('style');
    const links = Array.from(live.querySelectorAll('link'));
    const linkClones = root.querySelectorAll('link');
    for (const sheet of Array.from(document.styleSheets)) {
      const owner = sheet.ownerNode;
      if (!owner) continue;
      const text = rulesText(sheet);
      if (owner.nodeName === 'STYLE') {
        const clone = styleClones[styles.indexOf(owner as HTMLStyleElement)];
        if (clone && text !== null) clone.textContent = text;
      } else if (owner.nodeName === 'LINK' && text !== null) {
        const clone = linkClones[links.indexOf(owner as HTMLLinkElement)];
        if (!clone) continue;
        const inlined = document.createElement('style');
        const media = (owner as HTMLLinkElement).media;
        if (media) inlined.setAttribute('media', media);
        inlined.setAttribute('data-uo-export-href', (owner as HTMLLinkElement).href);
        inlined.textContent = text;
        clone.replaceWith(inlined);
      }
    }
    for (const sheet of document.adoptedStyleSheets ?? []) {
      const text = rulesText(sheet);
      if (text === null) continue;
      const style = document.createElement('style');
      style.textContent = text;
      (root.querySelector('head') ?? root).append(style);
    }
    // A link to a stylesheet keeps its address absolute, for the parent to read.
    for (const link of root.querySelectorAll('link[href]')) {
      link.setAttribute('href', new URL(link.getAttribute('href') ?? '', document.baseURI).href);
    }
    for (const el of root.querySelectorAll('script, noscript, base')) el.remove();
    for (const el of [root, ...Array.from(root.querySelectorAll('*'))]) {
      for (const attr of Array.from(el.attributes)) {
        if (attr.name === 'data-uo-id' || attr.name.startsWith('data-uo-rt-')) {
          el.removeAttribute(attr.name);
        }
      }
    }
    // The canvas's background: the root's, else the body's (CSS background propagation).
    const transparent = (color: string) => color === 'transparent' || color === 'rgba(0, 0, 0, 0)';
    let ground = getComputedStyle(live).backgroundColor;
    if (transparent(ground) && document.body)
      ground = getComputedStyle(document.body).backgroundColor;
    if (!transparent(ground)) root.setAttribute('data-uo-export-ground', ground);
    return '<!doctype html>\n' + root.outerHTML;
  }

  function rectOf(id: string) {
    const el = document.querySelector(`[data-uo-id="${CSS.escape(id)}"]`);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: r.height };
  }

  function send(message: unknown) {
    if (port) call(post, port, [message]);
  }

  // The channel (CANVAS-EDIT-002): the runtime's own port goes with `uo:ready`, posted now,
  // before any design script; the first message on it is `uo:port`. Nothing comes in on the
  // window, which a design script can take over.
  const channel = new MessageChannel();
  const own = channel.port1;
  own.addEventListener('message', (message) => {
    const request = message.data as {
      type?: unknown;
      reqId?: unknown;
      element?: unknown;
      unmarked?: unknown;
    };
    if (!port) {
      if (request?.type !== 'uo:port') return;
      port = own;
      if (Array.isArray(request.unmarked)) mark(request.unmarked as Unmarked[]);
      return;
    }
    if (request?.type !== 'uo:snapshot') return;
    void settled().then(() => {
      const rect = typeof request.element === 'string' ? rectOf(request.element) : null;
      let html: string | null = null;
      try {
        html = snapshot();
      } catch {
        html = null;
      }
      const body = document.body;
      const contentHeight = Math.max(
        document.documentElement.scrollHeight,
        body ? body.scrollHeight : 0,
      );
      send({ type: 'uo:snapshot-result', reqId: request.reqId, html, rect, contentHeight });
    });
  });
  // Its messages wait until the document has parsed.
  const start = () => own.start();
  if (document.readyState === 'loading')
    addEventListener('DOMContentLoaded', start, { once: true, capture: true });
  else start();
  parent.postMessage({ type: 'uo:ready' }, '*', [channel.port2]);
}

// Shared by every editor on the page: the script is one for all. Inline until the editor's
// build gives its file (runtime/register.ts), which a page's strict policy allows.
let slot: string | undefined;

/** The runtime slot of an export's frame, for `renderFrame`'s `runtime`. */
export function exportRuntimeSlot(): string {
  return (slot ??= `<script data-uo-runtime>(${exportRuntime.toString()})()</script>`);
}

/** Sets the export's runtime slot: its script by URL (runtime/register.ts). */
export function setExportRuntime(script: string): void {
  slot = script;
}
