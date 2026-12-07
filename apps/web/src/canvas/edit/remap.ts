// spec: CANVAS-PROTO-010 (interaction targets on copies), CANVAS-IO-017 (frame paste)

const FRAME_ACTIONS = new Set(['navigate', 'overlay', 'swap-overlay']);

/** One action with its frame target in `map` rewritten, or undefined when nothing changes. */
export function remapAction(value: string, map: ReadonlyMap<string, string>): string | undefined {
  const colon = value.indexOf(':');
  if (colon < 0 || !FRAME_ACTIONS.has(value.slice(0, colon).trim())) return undefined;
  const rest = value.slice(colon + 1);
  const target = rest.trim();
  const to = map.get(target);
  if (to === undefined) return undefined;
  const start = colon + 1 + (rest.length - rest.trimStart().length);
  return value.slice(0, start) + to + value.slice(start + target.length);
}

function remapJson(json: string, map: ReadonlyMap<string, string>): string | undefined {
  let list: unknown;
  try {
    list = JSON.parse(json);
  } catch {
    return undefined;
  }
  if (!Array.isArray(list)) return undefined;
  let changed = false;
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as { action?: unknown };
    if (typeof e.action !== 'string') continue;
    const to = remapAction(e.action, map);
    if (to === undefined) continue;
    e.action = to;
    changed = true;
  }
  return changed ? JSON.stringify(list) : undefined;
}

const ENTITIES: Record<string, string> = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>' };

function decode(text: string): string {
  return text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code =
        e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

const encode = (text: string, quote: string) =>
  text
    .replace(/&/g, '&amp;')
    .replace(quote === "'" ? /'/g : /"/g, quote === "'" ? '&#39;' : '&quot;');

const ATTRS = /(\sdata-uo-(action|interactions)\s*=\s*)("([^"]*)"|'([^']*)')/gi;

/**
 * A frame's HTML with every `navigate:`, `overlay:` and `swap-overlay:` target in `map` (old frame
 * id → new) rewritten, in both `data-uo-action` and `data-uo-interactions`. Other targets and the
 * rest of the HTML are kept byte for byte.
 */
export function remapTargets(html: string, map: ReadonlyMap<string, string>): string {
  if (map.size === 0) return html;
  return html.replace(ATTRS, (whole, lead: string, kind: string, _q, dq?: string, sq?: string) => {
    const quote = dq === undefined ? "'" : '"';
    const value = decode(dq ?? sq ?? '');
    const to = kind.toLowerCase() === 'action' ? remapAction(value, map) : remapJson(value, map);
    return to === undefined ? whole : `${lead}${quote}${encode(to, quote)}${quote}`;
  });
}
