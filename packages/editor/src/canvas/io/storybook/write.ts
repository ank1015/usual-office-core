// Writing a Storybook import (CANVAS-IO-018) as one batch: colour custom properties become colour
// tokens, `--radius*` radius tokens, `--font-*` family lists font-family tokens, dark values a
// `dark` theme; fonts the CSS uses become font assets; each component a `createComponent` with
// `from: { html, css }`, or, when this folder imported it before and its content hash changed,
// an `updateComponent`. What this import did not make is left alone; an unchanged hash is
// skipped. The batch ends with `setStorybookSource`.

import type { Canvas, Op } from '@usual-office/core/canvas';

import { toPropName } from '../../assets/logic.ts';
import type { Capture } from './capture.ts';

/** One component's captures: the base story, each variant prop's values, its text args. */
export type Captured = {
  title: string;
  name: string;
  story: string;
  base: Capture;
  variants: { prop: string; base: string; values: { value: string; capture: Capture }[] }[];
  texts: { prop: string; value: string }[];
};

/** A source record as the canvas file keeps it (CANVAS-IO-018). */
export type SourceRecord = {
  id: string;
  folder: string;
  importedAt: number;
  components: { title: string; story: string; component: string; hash: string }[];
  tokens: string[];
};

const RESERVED = new Set(['component', 'id', 'class', 'style', 'overrides', 'slot']);
function propName(label: string): string {
  const name = toPropName(label);
  return RESERVED.has(name) ? `${name}-value` : name;
}

/** The canvas's Storybook sources. */
export function storybookSources(canvas: Canvas): SourceRecord[] {
  const revision = canvas.revision();
  const known = sourcesRead.get(canvas);
  if (known?.revision === revision) return known.sources;
  let sources: SourceRecord[] = [];
  try {
    const file = JSON.parse(canvas.toJson({ assetData: false })) as {
      storybook?: { sources?: SourceRecord[] };
    };
    sources = file.storybook?.sources ?? [];
  } catch {
    /* A canvas that cannot be written has no sources to show. */
  }
  sourcesRead.set(canvas, { revision, sources });
  return sources;
}

/** The sources read at a canvas's revision: the file is written once per change, not per render. */
// By canvas: kept by content, whichever editor writes it.
const sourcesRead = new WeakMap<Canvas, { revision: number; sources: SourceRecord[] }>();

/** The style rules of a CSS text, as the browser reads them. */
function rulesOf(css: string): CSSRule[] {
  const sheet = new CSSStyleSheet();
  try {
    sheet.replaceSync(css);
  } catch {
    return [];
  }
  return [...sheet.cssRules];
}

function classesOf(html: string) {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  const root = doc.body.firstElementChild;
  const own = new Set<string>();
  const inside = new Set<string>();
  for (const c of root?.classList ?? []) own.add(c);
  for (const el of root?.querySelectorAll('[class]') ?? [])
    for (const c of el.classList) inside.add(c);
  return { own, inside };
}

const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A rule with each mapped class written as its variant's attribute on the root. */
function rewriteRule(rule: CSSRule, map: Map<string, { attr: string; own: boolean }>): string {
  if (rule instanceof CSSStyleRule) {
    let selector = rule.selectorText;
    for (const [c, { attr, own }] of map) {
      selector = selector.replace(
        new RegExp(`\\.${escapeRe(c)}(?![\\w-])`, 'g'),
        own ? attr : `${attr} .${c}`,
      );
    }
    return `${selector} {${rule.style.cssText}}`;
  }
  if (rule instanceof CSSGroupingRule) {
    const head = rule.cssText.slice(0, rule.cssText.indexOf('{')).trim();
    return `${head} {${[...rule.cssRules].map((r) => rewriteRule(r, map)).join('\n')}}`;
  }
  return rule.cssText;
}

/** A component's template and CSS from its captures: variants as attributes on the root. */
export function componentMarkup(captured: Captured): { html: string; css: string } {
  const map = new Map<string, { attr: string; own: boolean }>();
  for (const variant of captured.variants) {
    const all = [
      { value: variant.base, capture: captured.base },
      ...variant.values.filter((v) => v.value !== variant.base),
    ];
    const seen = new Map<string, Set<string>>();
    const ownAt = new Map<string, boolean>();
    for (const { value, capture } of all) {
      const { own, inside } = classesOf(capture.html);
      for (const c of [...own, ...inside]) {
        seen.set(c, (seen.get(c) ?? new Set()).add(value));
        if (own.has(c)) ownAt.set(c, true);
      }
    }
    for (const [c, values] of seen) {
      if (values.size !== 1 || all.length < 2) continue;
      const [value] = [...values];
      map.set(c, { attr: `[data-${variant.prop}="${value}"]`, own: ownAt.get(c) === true });
    }
  }
  const css: string[] = [];
  const add = (text: string) => {
    if (!css.includes(text)) css.push(text);
  };
  for (const capture of [
    captured.base,
    ...captured.variants.flatMap((v) => v.values.map((x) => x.capture)),
  ]) {
    for (const rule of rulesOf(stripFaces(capture.css))) add(rewriteRule(rule, map));
  }
  const doc = new DOMParser().parseFromString(`<body>${captured.base.html}</body>`, 'text/html');
  for (const el of doc.body.querySelectorAll('[class]')) {
    for (const c of Array.from(el.classList)) if (map.get(c)?.own) el.classList.remove(c);
    if (!el.classList.length) el.removeAttribute('class');
  }
  // Text args shown as text: the element showing the value binds the prop.
  for (const { prop, value } of captured.texts) {
    const el = [...doc.body.querySelectorAll('*')].find(
      (e) =>
        [...e.childNodes].some(
          (n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim() === value,
        ) && !e.hasAttribute('data-uo-prop'),
    );
    if (el) el.setAttribute('data-uo-prop', prop);
  }
  return { html: doc.body.innerHTML.trim(), css: css.join('\n') };
}

/** CSS without its @font-face rules (fonts travel as assets). */
function stripFaces(css: string): string {
  return css.replace(/@font-face\s*\{[^}]*\}/g, '');
}

/** The @font-face rules a capture's CSS holds, with their bytes. */
async function fontFaces(css: string) {
  const faces: {
    family: string;
    weight: string;
    style: 'normal' | 'italic';
    mime: string;
    bytes: Uint8Array;
  }[] = [];
  for (const m of css.matchAll(/@font-face\s*\{([^}]*)\}/g)) {
    const body = m[1] ?? '';
    const family = /font-family:\s*([^;]+)/
      .exec(body)?.[1]
      ?.trim()
      .replace(/^["']|["']$/g, '');
    const url = /url\(\s*["']?(data:[^"')]+)["']?\s*\)/.exec(body)?.[1];
    if (!family || !url) continue;
    const weight = /font-weight:\s*([^;]+)/.exec(body)?.[1]?.trim() ?? '400';
    const style = /font-style:\s*italic/.test(body) ? 'italic' : 'normal';
    const mime = /^data:([^;,]+)/.exec(url)?.[1] ?? 'font/woff2';
    const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
    faces.push({
      family,
      weight: weight === 'normal' ? '400' : weight === 'bold' ? '700' : weight,
      style,
      mime,
      bytes,
    });
  }
  return faces;
}

/** A content hash of a component's capture. */
export async function contentHash(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The token kind a custom property becomes, or none. */
export function tokenKind(
  name: string,
  value: string,
): 'color' | 'radius' | 'fontFamily' | undefined {
  if (/^--radius/i.test(name)) return 'radius';
  if (/^--font-/i.test(name) && /,|^["']/.test(value)) return 'fontFamily';
  if (
    typeof CSS !== 'undefined' &&
    CSS.supports('color', value) &&
    !/^(inherit|initial|unset|currentcolor)$/i.test(value)
  )
    return 'color';
  return undefined;
}

export type Written = {
  ops: Op[];
  created: number;
  updated: number;
  skipped: number;
  /** Custom properties not made tokens: the tab had no room for them. */
  tokensLeftOut: number;
};

/** spec: CANVAS-TOKEN (tokens.md) — a tab holds at most 500 tokens. */
export const MAX_TOKENS = 500;

/**
 * The import's batch. `previous` is this folder's earlier source (a sync), `newId` makes ids.
 */
export async function importBatch(
  canvas: Canvas,
  folder: string,
  captured: readonly Captured[],
  previous: SourceRecord | undefined,
  newId: (prefix: string) => string,
): Promise<Written> {
  const ops: Op[] = [];
  const madeTokens = new Set(previous?.tokens ?? []);
  const tokens = canvas.tokens();
  const tokenIds: string[] = [...madeTokens].filter((id) => tokens.some((t) => t.id === id));
  let room = MAX_TOKENS - tokens.length;
  let tokensLeftOut = 0;

  // Tokens, with a dark theme for dark values.
  const light = new Map<string, string>();
  const dark = new Map<string, string>();
  for (const c of captured) {
    for (const capture of [c.base, ...c.variants.flatMap((v) => v.values.map((x) => x.capture))]) {
      for (const [k, v] of Object.entries(capture.light)) if (!light.has(k)) light.set(k, v);
      for (const [k, v] of Object.entries(capture.dark)) if (!dark.has(k)) dark.set(k, v);
    }
  }
  let darkTheme = canvas.tokenThemes().find((t) => t.name.toLowerCase() === 'dark')?.id;
  const wantsDark = [...light.keys()].some((k) => dark.has(k) && tokenKind(k, light.get(k) ?? ''));
  if (wantsDark && !darkTheme) {
    darkTheme = newId('th');
    ops.push({ type: 'createTheme', id: darkTheme, name: 'dark' });
  }
  for (const [name, value] of light) {
    const kind = tokenKind(name, value);
    if (!kind) continue;
    const themes =
      darkTheme && dark.has(name) ? { [darkTheme]: dark.get(name) ?? value } : undefined;
    const existing = tokens.find((t) => t.name === name);
    if (existing) {
      if (madeTokens.has(existing.id))
        ops.push({ type: 'setToken', token: existing.id, value, ...(themes && { themes }) });
      continue;
    }
    // What fits is made; the rest is counted, so the import is not refused whole.
    if (room <= 0) {
      tokensLeftOut++;
      continue;
    }
    room--;
    const id = newId('tk');
    tokenIds.push(id);
    ops.push({ type: 'createToken', id, name, kind, value, ...(themes && { themes }) });
  }

  // Fonts the CSS uses, as font assets.
  const families = new Set(
    canvas
      .assets()
      .flatMap((a) => (a.font ? [`${a.font.family}|${a.font.weight}|${a.font.style}`] : [])),
  );
  for (const c of captured) {
    for (const face of await fontFaces(c.base.css)) {
      const key = `${face.family}|${face.weight}|${face.style}`;
      if (families.has(key)) continue;
      families.add(key);
      const ext = face.mime.split('/')[1] ?? 'woff2';
      ops.push({
        type: 'addAsset',
        id: newId('font'),
        name: `${face.family}-${face.weight}${face.style === 'italic' ? '-italic' : ''}.${ext}`,
        mime: face.mime,
        bytes: face.bytes,
        font: { family: face.family, weight: face.weight, style: face.style },
      });
    }
  }

  // Components.
  const components = canvas.components({ status: 'active' });
  const page = canvas.pages().find((p) => p.name === 'Components')?.id ?? newId('pg');
  const records = new Map((previous?.components ?? []).map((r) => [r.title, r]));
  const made = new Set<string>();
  let created = 0;
  let updated = 0;
  let skipped = 0;
  for (const c of captured) {
    const { html, css } = componentMarkup(c);
    const props = [
      ...c.variants.map((v) => ({
        name: v.prop,
        kind: 'enum' as const,
        options: [v.base, ...v.values.map((x) => x.value).filter((x) => x !== v.base)],
        default: v.base,
      })),
      ...c.texts.map((t) => ({ name: t.prop, kind: 'text' as const })),
    ];
    const hash = await contentHash(JSON.stringify({ html, css, props }));
    const before = records.get(c.title);
    const mine = before && components.find((d) => d.id === before.component);
    if (mine) {
      if (before.hash === hash) {
        skipped++;
        continue;
      }
      ops.push({ type: 'updateComponent', component: mine.id, html, css, props });
      records.set(c.title, { ...before, story: c.story, hash });
      updated++;
      continue;
    }
    if (components.some((d) => d.name.toLowerCase() === c.name.toLowerCase())) {
      skipped++;
      continue;
    }
    const id = newId('sbc');
    ops.push({
      type: 'createComponent',
      id,
      name: c.name,
      props,
      inferProps: false,
      from: { html, css, frame: newId('f'), page },
    } as Op);
    records.set(c.title, { title: c.title, story: c.story, component: id, hash });
    made.add(id);
    created++;
  }

  ops.push({
    type: 'setStorybookSource',
    id: previous?.id ?? newId('sb'),
    folder,
    importedAt: Date.now(),
    // The engine takes only components the canvas has: one deleted since is not recorded.
    components: [...records.values()].filter(
      (r) => made.has(r.component) || components.some((d) => d.id === r.component),
    ),
    tokens: tokenIds,
  });
  return { ops, created, updated, skipped, tokensLeftOut };
}

export { propName };
