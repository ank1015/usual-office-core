// The carried CSS of copied elements (CANVAS-EDIT-039): the rules of a frame's `style` elements
// that reach the copied subtrees, scoped to them, with the `@keyframes`, `@font-face` and custom
// properties they read; and its merge into a frame's `data-uo-carried` block. Pure.

export type CssRule =
  | { kind: 'style'; selector: string; body: string }
  | { kind: 'group'; prelude: string; rules: CssRule[] }
  | { kind: 'keyframes'; name: string; text: string }
  | { kind: 'fontFace'; family: string; text: string }
  | { kind: 'other'; text: string };

/** The index just past the block that opens at `open` (a `{`), skipping strings and comments. */
function blockEnd(css: string, open: number): number {
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    const c = css[i];
    if (c === '"' || c === "'") {
      const close = css.indexOf(c, i + 1);
      i = close === -1 ? css.length : close;
    } else if (c === '/' && css[i + 1] === '*') {
      const close = css.indexOf('*/', i + 2);
      i = close === -1 ? css.length : close + 1;
    } else if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  return css.length;
}

const GROUPS = /^@(media|supports|layer|container|document)\b/i;

/** The rules of a stylesheet, groups nested. */
export function parseCss(text: string): CssRule[] {
  const css = text.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules: CssRule[] = [];
  let at = 0;
  while (at < css.length) {
    const open = css.indexOf('{', at);
    const semi = css.indexOf(';', at);
    if (open === -1) break;
    // A statement at-rule (`@import …;`) before the next block.
    if (semi !== -1 && semi < open && css.slice(at, semi).trim().startsWith('@')) {
      rules.push({ kind: 'other', text: `${css.slice(at, semi).trim()};` });
      at = semi + 1;
      continue;
    }
    const prelude = css.slice(at, open).trim();
    const end = blockEnd(css, open);
    const inner = css.slice(open + 1, end - 1);
    if (GROUPS.test(prelude)) rules.push({ kind: 'group', prelude, rules: parseCss(inner) });
    else if (/^@(-webkit-)?keyframes\b/i.test(prelude))
      rules.push({
        kind: 'keyframes',
        name: prelude.replace(/^@(-webkit-)?keyframes\s+/i, '').trim(),
        text: css.slice(at, end).trim(),
      });
    else if (/^@font-face\b/i.test(prelude)) {
      const family = /font-family\s*:\s*([^;]+)/i.exec(inner)?.[1] ?? '';
      rules.push({
        kind: 'fontFace',
        family: family.trim().replace(/^["']|["']$/g, ''),
        text: css.slice(at, end).trim(),
      });
    } else if (prelude.startsWith('@'))
      rules.push({ kind: 'other', text: css.slice(at, end).trim() });
    else if (prelude) rules.push({ kind: 'style', selector: prelude, body: inner.trim() });
    at = end;
  }
  return rules;
}

/** A selector list's selectors, split at top-level commas. */
export function splitSelectors(list: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (c === ',' && depth === 0) {
      out.push(list.slice(start, i).trim());
      start = i + 1;
    }
  }
  out.push(list.slice(start).trim());
  return out.filter(Boolean);
}

const STATES =
  /:(hover|focus|focus-visible|focus-within|active|visited|link|any-link|target|checked|disabled|enabled|placeholder-shown|invalid|valid|default|indeterminate)\b/g;

/** A selector split into what an element must match and its pseudo-element (`::before`). */
export function selectorParts(selector: string): { test: string; base: string; pseudo: string } {
  const m =
    /(::?(before|after|placeholder|marker|selection|first-line|first-letter|backdrop|file-selector-button))$/i.exec(
      selector,
    );
  const pseudo = m?.[1] ?? '';
  const base = pseudo ? selector.slice(0, -pseudo.length) : selector;
  const test = base.replace(STATES, '').trim() || '*';
  return { test: /[\s>+~]$/.test(test) ? `${test}*` : test, base, pseudo };
}

export function scoped(selector: string, scope: string): string {
  const { base, pseudo } = selectorParts(selector);
  const s = `[data-uo-carried-scope="${scope}"]`;
  return `:is(${s}, ${s} *):is(${base || '*'})${pseudo}`;
}

/**
 * The carried CSS for some copied subtrees: each rule with a selector that matches an element in
 * them (states such as `:hover` kept), scoped to `scope`, in its group rules; then the keyframes,
 * font faces and custom properties those rules read.
 */
export function carryCss(
  sheets: readonly string[],
  matches: (selector: string) => boolean,
  scope: string,
): string {
  const rules = sheets.flatMap(parseCss);
  const declared = new Map<string, string>();
  const keyframes = new Map<string, string>();
  const faces: { family: string; text: string }[] = [];
  const index = (list: readonly CssRule[]) => {
    for (const r of list) {
      if (r.kind === 'group') index(r.rules);
      else if (r.kind === 'keyframes') keyframes.set(r.name, r.text);
      else if (r.kind === 'fontFace') faces.push(r);
      else if (r.kind === 'style') {
        for (const m of r.body.matchAll(/(--[\w-]+)\s*:\s*([^;]+)/g))
          if (m[1] && m[2] && !declared.has(m[1])) declared.set(m[1], m[2].trim());
      }
    }
  };
  index(rules);
  const bodies: string[] = [];
  const keep = (list: readonly CssRule[]): string[] => {
    const out: string[] = [];
    for (const r of list) {
      if (r.kind === 'group') {
        const inner = keep(r.rules);
        if (inner.length > 0) out.push(`${r.prelude} {\n${inner.join('\n')}\n}`);
      } else if (r.kind === 'style') {
        const kept = splitSelectors(r.selector).filter((s) => {
          try {
            return matches(selectorParts(s).test);
          } catch {
            return false;
          }
        });
        if (kept.length === 0) continue;
        bodies.push(r.body);
        out.push(`${kept.map((s) => scoped(s, scope)).join(', ')} { ${r.body} }`);
      }
    }
    return out;
  };
  const kept = keep(rules);
  if (kept.length === 0) return '';
  const read = bodies.join('\n');
  const extra: string[] = [];
  for (const [name, text] of keyframes)
    if (new RegExp(`\\b${escape(name)}\\b`).test(read)) extra.push(text);
  for (const face of faces) if (face.family && read.includes(face.family)) extra.push(face.text);
  const vars = [...new Set([...read.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1] ?? ''))]
    .filter((v) => declared.has(v))
    .map((v) => `${v}: ${declared.get(v)};`);
  if (vars.length > 0) extra.push(`[data-uo-carried-scope="${scope}"] { ${vars.join(' ')} }`);
  return [...extra, ...kept].join('\n');
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * The HTML ids a batch's `renameIds` gives copies (CANVAS-EL-029), as the engine names them:
 * `<id>-copy`, then `-copy-2`, … skipping ids in use. With `clashes` only ids in use are renamed.
 */
export function predictRenames(
  used: ReadonlySet<string>,
  incoming: readonly string[],
  mode: 'clashes' | 'all',
): Map<string, string> {
  const map = new Map<string, string>();
  const taken = new Set<string>();
  const free = (c: string) => !used.has(c) && !taken.has(c) && !incoming.includes(c);
  for (const id of incoming) {
    if (!id || map.has(id) || (mode === 'clashes' && !used.has(id))) continue;
    let to = `${id}-copy`;
    for (let k = 2; !free(to); k++) to = `${id}-copy-${k}`;
    taken.add(to);
    map.set(id, to);
  }
  return map;
}

const word = (name: string) => new RegExp(`(?<![\\w-])${escape(name)}(?![\\w-])`, 'g');

/** CSS with `#id` in selectors and `url(#id)` in bodies following renamed ids. */
export function renameIds(css: string, ids: ReadonlyMap<string, string>): string {
  if (ids.size === 0 || !css.trim()) return css;
  const selector = (text: string) => {
    let out = text;
    for (const [from, to] of ids)
      out = out.replace(new RegExp(`#${escape(from)}(?![\\w-])`, 'g'), `#${to}`);
    return out;
  };
  const body = (text: string) =>
    text.replace(/url\(\s*(["']?)#([^"')\s]+)\1\s*\)/g, (m, q: string, id: string) => {
      const to = ids.get(id);
      return to ? `url(${q}#${to}${q})` : m;
    });
  const map = (list: readonly CssRule[]): CssRule[] =>
    list.map((r) => {
      if (r.kind === 'style') return { ...r, selector: selector(r.selector), body: body(r.body) };
      if (r.kind === 'group') return { ...r, rules: map(r.rules) };
      return { ...r, text: body(r.text) } as CssRule;
    });
  return map(parseCss(css)).map(ruleText).join('\n');
}

/**
 * For copies whose ids were renamed (Duplicate, CANVAS-EDIT-037): the frame's rules with a
 * selector naming a renamed id, cut to those selectors and renamed, in their group rules.
 */
export function idRules(sheets: readonly string[], ids: ReadonlyMap<string, string>): string {
  if (ids.size === 0) return '';
  const names = (sel: string) =>
    [...ids.keys()].some((id) => new RegExp(`#${escape(id)}(?![\\w-])`).test(sel));
  const keep = (list: readonly CssRule[]): string[] =>
    list.flatMap((r) => {
      if (r.kind === 'group') {
        const inner = keep(r.rules);
        return inner.length > 0 ? [`${r.prelude} {\n${inner.join('\n')}\n}`] : [];
      }
      if (r.kind !== 'style') return [];
      const sel = splitSelectors(r.selector).filter(names);
      return sel.length > 0 ? [`${sel.join(', ')} { ${r.body} }`] : [];
    });
  const css = keep(sheets.flatMap(parseCss)).join('\n');
  return css ? renameIds(css, ids) : '';
}

function flat(list: readonly CssRule[]): CssRule[] {
  return list.flatMap((r) => (r.kind === 'group' ? flat(r.rules) : [r]));
}

/** A name not in `taken`: `<name>-2`, `<name>-3`, … */
function freeName(name: string, taken: Set<string>): string {
  let k = 2;
  while (taken.has(`${name}-${k}`)) k++;
  const to = `${name}-${k}`;
  taken.add(to);
  return to;
}

/** Added CSS with `@keyframes` and font names that clash with the frame's renamed, and their uses. */
function renameClashes(added: string, sheets: readonly string[]): string {
  const have = flat(sheets.flatMap(parseCss));
  const frames = new Map<string, Set<string>>();
  const fonts = new Map<string, Set<string>>();
  for (const r of have) {
    if (r.kind === 'keyframes') frames.set(r.name, (frames.get(r.name) ?? new Set()).add(r.text));
    if (r.kind === 'fontFace') fonts.set(r.family, (fonts.get(r.family) ?? new Set()).add(r.text));
  }
  const incoming = flat(parseCss(added));
  const frameNames = new Set([
    ...frames.keys(),
    ...incoming.flatMap((r) => (r.kind === 'keyframes' ? [r.name] : [])),
  ]);
  const fontNames = new Set([
    ...fonts.keys(),
    ...incoming.flatMap((r) => (r.kind === 'fontFace' ? [r.family] : [])),
  ]);
  const animations = new Map<string, string>();
  const families = new Map<string, string>();
  for (const r of incoming) {
    if (r.kind === 'keyframes' && !animations.has(r.name)) {
      const own = frames.get(r.name);
      if (own && !own.has(r.text)) animations.set(r.name, freeName(r.name, frameNames));
    } else if (r.kind === 'fontFace' && !families.has(r.family)) {
      const own = fonts.get(r.family);
      if (own && !own.has(r.text)) families.set(r.family, freeName(r.family, fontNames));
    }
  }
  let out = added;
  for (const [from, to] of animations) {
    out = out.replace(
      new RegExp(`(@(?:-webkit-)?keyframes\\s+)${escape(from)}(?![\\w-])`, 'gi'),
      `$1${to}`,
    );
    out = out.replace(
      /(animation(?:-name)?\s*:\s*)([^;}]+)/gi,
      (_, lead: string, value: string) => lead + value.replace(word(from), to),
    );
  }
  for (const [from, to] of families) {
    out = out.replace(
      /(font(?:-family)?\s*:\s*)([^;}]+)/gi,
      (_, lead: string, value: string) =>
        lead +
        value
          .replace(new RegExp(`(["'])${escape(from)}\\1`, 'g'), `$1${to}$1`)
          .replace(word(from), to),
    );
  }
  return out;
}

/**
 * The carried CSS of a clipboard's `style` (scopes renamed) merged into a frame's block: rules
 * de-duplicated, and `@keyframes` and font names that clash with the frame's CSS (`sheets`)
 * renamed.
 */
export function mergeCarried(
  existing: string | null,
  added: string,
  sheets: readonly string[] = [],
): string | null {
  const have = existing ? parseCss(existing) : [];
  const seen = new Set(have.map(ruleText));
  const out = existing?.trim() ? [existing.trim()] : [];
  for (const r of parseCss(renameClashes(added, sheets))) {
    const text = ruleText(r);
    if (seen.has(text)) continue;
    seen.add(text);
    out.push(text);
  }
  return out.length > 0 ? out.join('\n') : null;
}

function ruleText(r: CssRule): string {
  switch (r.kind) {
    case 'style':
      return `${r.selector} { ${r.body} }`;
    case 'group':
      return `${r.prelude} {\n${r.rules.map(ruleText).join('\n')}\n}`;
    default:
      return r.text;
  }
}

/** The `style data-uo-carried` element for a block's CSS. */
export function carriedBlock(css: string): string {
  return `<style data-uo-carried>\n${css}\n</style>`;
}

/** The CSS text of the `style` elements in some HTML; the carried block's apart. */
export function stylesOf(html: string): { sheets: string[]; carried: string | null } {
  const sheets: string[] = [];
  let carried: string | null = null;
  for (const m of html.matchAll(/<style\b([^>]*)>([\s\S]*?)<\/style>/gi)) {
    if (/\bdata-uo-carried\b/i.test(m[1] ?? '')) carried = m[2] ?? '';
    else sheets.push(m[2] ?? '');
  }
  return { sheets: carried === null ? sheets : [...sheets, carried], carried };
}
