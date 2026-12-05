// What a page's frame tells its host beyond the bridge's own messages (decision 0024), for the
// render view a preview link opens (src/render): what failed (requests the frame's policy refused, what did not
// load, `fetch`es that failed: the bridge itself says the scripts' errors), how tall the page is,
// and when it has settled. Runs inside the bridge (`bridgeShim`'s `extra`), with its `post` and
// `api`, before any script of the page's. The editor ignores these messages.

/** A message of these from the frame. */
export type PageReport =
  | {
      kind: 'error';
      message: string;
      /** None for the bridge's own: a script's error, a rejection, `usual.reportError`. */
      source?: 'policy' | 'load' | 'network';
      url?: string;
    }
  | { kind: 'size'; height: number }
  | { kind: 'settled'; height: number };

export function isPageReport(message: unknown): message is PageReport {
  if (typeof message !== 'object' || message === null) return false;
  const kind = (message as { kind?: unknown }).kind;
  return kind === 'error' || kind === 'size' || kind === 'settled';
}

/** How long nothing must be loading before the page has settled. */
export const QUIET_MS = 500;

/**
 * Settled: the frame's document has loaded, the host has connected and sent what the page reads,
 * its fonts are ready, and no `fetch` has been under way for QUIET_MS.
 */
export const PAGE_REPORT = `
  {
    const reportUrl = (value) => { try { return String(value); } catch { return ''; } };
    document.addEventListener('securitypolicyviolation', (e) => {
      post({ kind: 'error', source: 'policy', url: e.blockedURI,
        message: 'Refused by the page\\'s policy (' + e.effectiveDirective + '): ' + e.blockedURI });
    });
    window.addEventListener('error', (e) => {
      const el = e.target;
      if (!(el instanceof Element)) return;
      const url = reportUrl(el.currentSrc || el.src || el.href || '');
      post({ kind: 'error', source: 'load', url,
        message: 'Could not load <' + el.tagName.toLowerCase() + '> ' + url });
    }, true);
    let pending = 0;
    const realFetch = window.fetch;
    window.fetch = function fetch(input, init) {
      const url = reportUrl(input && typeof input === 'object' && 'url' in input ? input.url : input);
      pending++;
      return realFetch(input, init).then((response) => {
        if (!response.ok) post({ kind: 'error', source: 'network', url,
          message: 'HTTP ' + response.status + ' from ' + url });
        return response;
      }, (error) => {
        post({ kind: 'error', source: 'network', url,
          message: 'Could not reach ' + url + ': ' + (error && error.message ? error.message : error) });
        throw error;
      }).finally(() => { pending--; quiet(); });
    };
    const height = () => Math.ceil(Math.max(document.documentElement.scrollHeight,
      document.body ? document.body.scrollHeight : 0));
    let told = -1;
    const tellSize = () => {
      const now = height();
      if (now !== told) { told = now; post({ kind: 'size', height: now }); }
    };
    let loaded = document.readyState === 'complete';
    let connected = false;
    let ready = false;
    let waiting = null;
    function quiet() {
      if (!ready || pending > 0) return;
      clearTimeout(waiting);
      waiting = setTimeout(() => {
        if (pending > 0) return;
        tellSize();
        post({ kind: 'settled', height: height() });
      }, ${QUIET_MS});
    }
    function start() {
      if (!loaded || !connected || ready) return;
      document.fonts.ready.then(() => {
        ready = true;
        new ResizeObserver(tellSize).observe(document.documentElement);
        quiet();
      });
    }
    window.addEventListener('load', () => { loaded = true; start(); });
    api.onChange(() => { if (!connected) { connected = true; start(); } });
  }
`;
