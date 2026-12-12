// Where the embed's files are (`assetsUrl`), and its stylesheet in the page or in a shadow root.
// Every file the build emits (wasm, workers, fonts, pictures) is found through
// `globalThis.usualOfficeAssets` (vite.config.ts), so serving them elsewhere is one setting.

declare global {
  var usualOfficeAssets: ((file: string) => string) | undefined;
}

/** Where the files are unless a page says (`embed.js`'s folder), and where they are once an
 * editor has used them: a page's editors share one place. */
let fallback: URL | undefined;
let base: URL | undefined;

/** The folder `embed.js` was loaded from: the files' place unless a page gives another. */
export function besideScript(script: string): void {
  fallback = new URL('./', script);
}

/** The folder the embed's files are served from: `given`, or where they already are. */
export function assetsBase(given?: string | URL): URL {
  if (given !== undefined) {
    const url = new URL(given, document.baseURI);
    if (!url.pathname.endsWith('/')) url.pathname += '/';
    if (base && base.href !== url.href)
      throw new Error(`This page's editors load their files from ${base.href}, not ${url.href}.`);
    base = url;
  }
  base ??= fallback;
  if (!base) throw new Error("Give assetsUrl: where the embed's files are served.");
  const from = base;
  globalThis.usualOfficeAssets = (file) => new URL(file, from).href;
  return from;
}

/** The stylesheet's link, in `place`'s `<head>` or shadow root (once each). */
export function linkStyles(place: Document | ShadowRoot): Promise<void> {
  const href = new URL('embed.css', assetsBase()).href;
  const parent = place instanceof Document ? place.head : place;
  let link = parent.querySelector<HTMLLinkElement>(`link[data-usual-office]`);
  if (!link) {
    link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    link.dataset['usualOffice'] = '';
    parent.prepend(link);
  }
  if (link.sheet) return Promise.resolve();
  const loading = link;
  return new Promise((resolve, reject) => {
    loading.addEventListener('load', () => resolve(), { once: true });
    loading.addEventListener('error', () => reject(new Error(`No stylesheet at ${href}`)), {
      once: true,
    });
  });
}

let fontsAdded = false;

/**
 * The stylesheet's fonts, added to the page: a shadow root's `@font-face` rules are not used,
 * so the fonts the editor draws with are given to `document.fonts` from its stylesheet.
 */
export function addFonts(root: ShadowRoot): void {
  if (fontsAdded) return;
  const sheet = root.querySelector<HTMLLinkElement>('link[data-usual-office]')?.sheet;
  if (!sheet) return;
  fontsAdded = true;
  const from = sheet.href ?? assetsBase().href;
  for (const rule of rulesOf(sheet)) {
    if (!(rule instanceof CSSFontFaceRule)) continue;
    const family = rule.style.getPropertyValue('font-family').replace(/^["']|["']$/g, '');
    const src = rule.style
      .getPropertyValue('src')
      .replace(
        /url\((["']?)([^)"']+)\1\)/g,
        (_, _q, url: string) => `url("${new URL(url, from)}")`,
      );
    if (!family || !src) continue;
    const descriptors: FontFaceDescriptors = {};
    for (const [property, descriptor] of [
      ['font-weight', 'weight'],
      ['font-style', 'style'],
      ['font-display', 'display'],
      ['unicode-range', 'unicodeRange'],
      ['font-stretch', 'stretch'],
    ] as const) {
      const value = rule.style.getPropertyValue(property);
      if (value) descriptors[descriptor] = value as never;
    }
    document.fonts.add(new FontFace(family, src, descriptors));
  }
}

function rulesOf(sheet: CSSStyleSheet): CSSRule[] {
  const rules: CSSRule[] = [];
  const walk = (list: CSSRuleList) => {
    for (const rule of list) {
      rules.push(rule);
      if (rule instanceof CSSGroupingRule || rule instanceof CSSLayerBlockRule) walk(rule.cssRules);
    }
  };
  walk(sheet.cssRules);
  return rules;
}
