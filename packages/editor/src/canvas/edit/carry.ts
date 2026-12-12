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
 * A copied subtree, as the carried CSS reads it: its elements in tree order, the root first.
 * `matched` gives the members a selector matches in the source frame, `local` those it matches
 * in the copy alone (detached), and `path` a member's place under the root as `:nth-child()`
 * steps.
 */
export type Subtree = {
  matched(selector: string): ReadonlySet<number>;
  local(selector: string): ReadonlySet<number>;
  path(index: number): string[];
  /** Whether the root matches `selector` in the source frame. */
  rootMatches(selector: string): boolean;
};

/** A complex selector's compounds and the combinators between them, at the top level. */
export function compounds(part: string): { items: string[]; joins: string[] } {
  const items: string[] = [];
  const joins: string[] = [];
  let depth = 0;
  let quote = '';
  let start = 0;
  for (let i = 0; i < part.length; i++) {
    const c = part[i] ?? '';
    if (c === '\\') {
      i++;
      continue;
    }
    if (quote) {
      if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (depth === 0 && /[\s>+~]/.test(c)) {
      let j = i;
      while (j < part.length && /[\s>+~]/.test(part[j] ?? '')) j++;
      if (i > start) {
        items.push(part.slice(start, i));
        joins.push(part.slice(i, j).trim() || ' ');
      }
      start = j;
      i = j - 1;
    }
  }
  items.push(part.slice(start));
  return { items, joins };
}

function joined(items: readonly string[], joins: readonly string[], from: number): string {
  return items
    .slice(from)
    .map((item, i) => {
      if (i === 0) return item;
      const join = joins[from + i - 1] ?? ' ';
      return `${join === ' ' ? ' ' : ` ${join} `}${item}`;
    })
    .join('');
}

/** One compound's top-level pseudo-classes, whole (`:not(:hover)`); pseudo-elements left out. */
export function pseudoClasses(compound: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = '';
  for (let i = 0; i < compound.length; i++) {
    const c = compound[i] ?? '';
    if (c === '\\') {
      i++;
      continue;
    }
    if (quote) {
      if (c === quote) quote = '';
      continue;
    }
    if (c === '"' || c === "'") quote = c;
    else if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (c === ':' && depth === 0) {
      const element = compound[i + 1] === ':';
      let j = i + (element ? 2 : 1);
      while (j < compound.length && /[\w-]/.test(compound[j] ?? '')) j++;
      if (compound[j] === '(') {
        let d = 0;
        do {
          const ch = compound[j];
          if (ch === '\\') j++;
          else if (ch === '(') d++;
          else if (ch === ')') d--;
          j++;
        } while (j < compound.length && d > 0);
      }
      if (!element) out.push(compound.slice(i, j));
      i = j - 1;
    }
  }
  return out;
}

type Weight = [number, number, number];

const add = (a: Weight, b: Weight): Weight => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const higher = (a: Weight, b: Weight): Weight =>
  a[0] !== b[0]
    ? a[0] > b[0]
      ? a
      : b
    : a[1] !== b[1]
      ? a[1] > b[1]
        ? a
        : b
      : a[2] >= b[2]
        ? a
        : b;

function listWeight(list: string): Weight {
  return splitSelectors(list)
    .map((part) => compounds(part).items.reduce<Weight>((sum, c) => add(sum, weight(c)), [0, 0, 0]))
    .reduce<Weight>(higher, [0, 0, 0]);
}

/** A compound's specificity: `:is()`, `:not()` and `:has()` as their heaviest argument. */
export function weight(compound: string): Weight {
  let total: Weight = [0, 0, 0];
  let rest = compound;
  for (const pseudo of pseudoClasses(compound)) {
    rest = rest.replace(pseudo, '');
    const m = /^:(not|is|has|where|nth-child|nth-last-child)\((.*)\)$/s.exec(pseudo);
    if (!m) total = add(total, [0, 1, 0]);
    else if (m[1] === 'where') continue;
    else if (m[1] === 'nth-child' || m[1] === 'nth-last-child') {
      total = add(total, [0, 1, 0]);
      const of = /\sof\s+(.*)$/s.exec(m[2] ?? '');
      if (of) total = add(total, listWeight(of[1] ?? ''));
    } else total = add(total, listWeight(m[2] ?? ''));
  }
  const bare = rest.replace(/\\./g, 'x').replace(/\[[^\]]*\]/g, '[]');
  const ids = (bare.match(/#[\w-]+/g) ?? []).length;
  const classes = (bare.match(/\.[\w-]+/g) ?? []).length + (bare.match(/\[\]/g) ?? []).length;
  const types =
    (bare.match(/(^|[\s>+~])[a-zA-Z][\w-]*/g) ?? []).length +
    (bare.match(/::[\w-]+/g) ?? []).length;
  return add(total, [ids, classes, types]);
}

/** Steps that match everything and weigh `w`: no element has these id, class or tag. */
function padding([ids, classes, types]: Weight): string {
  return ':not(#\\0)'.repeat(ids) + ':not(.\\0)'.repeat(classes) + ':not(uo-nil)'.repeat(types);
}

const POSITIONAL = /^:(nth-|first-|last-|only-)/;
const STATE = new RegExp(`^${STATES.source}`);

/**
 * A root's pseudo-class with its old place among its siblings resolved, as it stood in the
 * source: a positional check it passed goes, and so do the positional arguments of `:not()`.
 * In `:is()` or `:where()`, a positional argument it matched satisfied the whole.
 */
function resolvePositional(pseudo: string, subtree: Subtree): string {
  if (POSITIONAL.test(pseudo)) return '';
  const m = /^:(not|is|where)\((.*)\)$/s.exec(pseudo);
  if (!m) return pseudo;
  const args = splitSelectors(m[2] ?? '');
  const rest = args.filter((a) => !POSITIONAL.test(a));
  if (m[1] !== 'not') {
    const met = args.some((a) => POSITIONAL.test(a) && subtree.rootMatches(a));
    if (met || rest.length === 0) return '';
  }
  return rest.length > 0 ? `:${m[1]}(${rest.join(', ')})` : '';
}

/** The root's compound with its sibling position resolved, and the weight that went. */
function onRoot(compound: string, subtree: Subtree): { text: string; lost: Weight } {
  const all = pseudoClasses(compound);
  if (!all.some((p) => POSITIONAL.test(p) || /^:(not|is|where)\(/.test(p)))
    return { text: compound, lost: [0, 0, 0] };
  const base = all.reduce((rest, p) => rest.replace(p, ''), compound) || '*';
  const kept = all.map((p) => resolvePositional(p, subtree)).join('');
  return { text: `${base}${kept ? `:where(${kept})` : ''}`, lost: weight(all.join('')) };
}

const stateful = (compound: string) => pseudoClasses(compound).some((p) => STATE.test(p));

const sameSet = (a: ReadonlySet<number>, b: ReadonlySet<number>) =>
  a.size === b.size && [...a].every((i) => b.has(i));

/**
 * A selector cut down to the copied subtree (CANVAS-EDIT-039), or '' when it reaches nothing
 * there or rests on a state of an ancestor left behind. The longest suffix that matches the same
 * members in the copy alone stays, padded with the weight of the compounds cut off. When every
 * suffix reaches other members, each matched member is pinned by its path under the root. The
 * root's positional pseudo-classes are resolved as they stood.
 */
export function localized(part: string, subtree: Subtree, scope: string): string {
  const { test, base, pseudo } = selectorParts(part);
  const matched = subtree.matched(test);
  if (matched.size === 0) return '';
  const { items, joins } = compounds(base);
  const subject = items.length - 1;
  const lostBefore = (k: number) =>
    items.slice(0, k).reduce<Weight>((sum, c) => add(sum, weight(c)), [0, 0, 0]);
  let from: number | null = null;
  for (let k = 0; k < items.length; k++) {
    const local = subtree.local(selectorParts(joined(items, joins, k)).test);
    if (local.size === 0) continue;
    if (!sameSet(local, matched)) {
      // Whole, it reaches fewer here than in the source: a shorter one may reach them all.
      if (k === 0) continue;
      break;
    }
    if (items.slice(0, k).some(stateful)) return '';
    from = k;
    break;
  }
  const mark = `[data-uo-carried-scope="${scope}"]`;
  const subjectText = items[subject] ?? '*';
  if (from !== null) {
    const kept = joined(items, joins, from);
    const head = kept.slice(0, kept.length - subjectText.length);
    const lost = lostBefore(from);
    // The root's place among its old siblings is gone: a subject that matched it is resolved
    // there, and the rule keeps its checks for the members below.
    const resolved = matched.has(0) ? onRoot(subjectText, subtree) : null;
    if (!resolved || resolved.text === subjectText) return `${kept}${padding(lost)}${pseudo}`;
    const root = `${head}${resolved.text}:where(${mark})${padding(add(lost, resolved.lost))}${pseudo}`;
    return matched.size > 1
      ? `${kept}:not(:where(${mark}))${padding(lost)}${pseudo}, ${root}`
      : root;
  }
  // Every suffix reaches other members: pin each matched one by its path under the root.
  if (items.slice(0, subject).some(stateful)) return '';
  const lost = lostBefore(subject);
  return [...matched]
    .map((i) => {
      const own =
        i === 0 ? onRoot(subjectText, subtree) : { text: subjectText, lost: [0, 0, 0] as Weight };
      const path = [mark, ...subtree.path(i)].join(' > ');
      return `${own.text}:where(${path})${padding(add(lost, own.lost))}${pseudo}`;
    })
    .join(', ');
}

/**
 * The carried CSS for a copied subtree: each rule with a selector that matches an element in it
 * (states such as `:hover` kept), cut down to it and scoped to `scope`, in its group rules; then
 * the keyframes, font faces and custom properties those rules read.
 */
export function carryCss(sheets: readonly string[], subtree: Subtree, scope: string): string {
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
        const kept = splitSelectors(r.selector).flatMap((s) => {
          try {
            const cut = localized(s, subtree, scope);
            return cut ? splitSelectors(cut) : [];
          } catch {
            return [];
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
