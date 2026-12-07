// The Tokens tab and token binding without the drawing (CANVAS-TOKEN-013, -014): the kinds and
// their groups, a token's value under a theme, which design-panel property takes which kind,
// what a bound value names, and the batches each command applies (each one undo step).

import type { Canvas, Op, Token, TokenKind } from '@usual-office/core/canvas';

export type KindInfo = {
  kind: TokenKind;
  label: string;
  group: 'Surface' | 'Layout' | 'Type';
  /** The value a new token starts with in the editor (CANVAS-TOKEN-002). */
  initial: string;
};

/** The eleven kinds in their three groups, in the order of CANVAS-TOKEN-002. */
export const KINDS: readonly KindInfo[] = [
  { kind: 'color', label: 'Color', group: 'Surface', initial: '#111111' },
  { kind: 'opacity', label: 'Opacity', group: 'Surface', initial: '1' },
  { kind: 'radius', label: 'Radius', group: 'Surface', initial: '8px' },
  { kind: 'spacing', label: 'Spacing', group: 'Layout', initial: '8px' },
  { kind: 'container', label: 'Container', group: 'Layout', initial: '1200px' },
  { kind: 'breakpoint', label: 'Breakpoint', group: 'Layout', initial: '768px' },
  { kind: 'fontFamily', label: 'Font Family', group: 'Type', initial: 'Inter, sans-serif' },
  { kind: 'fontWeight', label: 'Font Weight', group: 'Type', initial: '400' },
  { kind: 'fontSize', label: 'Font Size', group: 'Type', initial: '16px' },
  { kind: 'lineHeight', label: 'Line Height', group: 'Type', initial: '1.5' },
  { kind: 'letterSpacing', label: 'Letter Spacing', group: 'Type', initial: '0em' },
];

export const kindInfo = (kind: TokenKind) => KINDS.find((k) => k.kind === kind) as KindInfo;

/** A name as the editor shows it: without `--`. */
export const shownName = (name: string) => name.replace(/^--/, '');

/** The default theme, which has no entry (CANVAS-TOKEN-004). */
export const DEFAULT_THEME = 'default';

/** A token's value under a theme, and whether it is the default's. */
export function themeValue(token: Token, theme: string): { value: string; inherited: boolean } {
  const own = theme === DEFAULT_THEME ? undefined : themeEntry(token, theme);
  return own === undefined
    ? { value: token.value, inherited: theme !== DEFAULT_THEME }
    : { value: own, inherited: false };
}

/** A token's own value under a theme (the wasm side gives a Map, JSON a record). */
export function themeEntry(token: Token, theme: string): string | undefined {
  const themes = token.themes as Map<string, string> | Record<string, string> | undefined;
  if (!themes) return undefined;
  return themes instanceof Map ? themes.get(theme) : themes[theme];
}

/** The tab's tokens by kind, in the tab's order, kinds without tokens left out. */
export function tokensByKind(canvas: Canvas): { info: KindInfo; tokens: Token[] }[] {
  const all = canvas.tokens();
  return KINDS.map((info) => ({ info, tokens: all.filter((t) => t.kind === info.kind) })).filter(
    (g) => g.tokens.length > 0,
  );
}

/** `theme-N` with the smallest N from 1 no theme has. */
export function nextThemeName(canvas: Canvas): string {
  const taken = new Set(canvas.tokenThemes().map((t) => t.name));
  for (let n = 1; ; n++) if (!taken.has(`theme-${n}`)) return `theme-${n}`;
}

/**
 * Picking a theme row: the selected frames, else every frame on the page, switched to it (the
 * default removes the attribute). Locked frames are left as they are.
 */
export function pickThemeOps(
  canvas: Canvas,
  page: string,
  selection: readonly string[],
  theme: string,
): Op[] {
  const onPage = canvas.frames({ page });
  const chosen = selection.length
    ? onPage.filter((f) => selection.includes(f.id))
    : onPage.filter((f) => !f.hidden);
  return chosen
    .filter((f) => !f.locked)
    .map((f) => ({
      type: 'setTheme',
      frame: f.id,
      theme: theme === DEFAULT_THEME ? undefined : theme,
    }));
}

/** The theme the frames show: the one they all name, the default when none, else undefined. */
export function shownTheme(canvas: Canvas, frames: readonly string[]): string | undefined {
  const themes = new Set(frames.map((f) => canvas.frameTheme(f) ?? DEFAULT_THEME));
  return themes.size === 1 ? [...themes][0] : themes.size === 0 ? DEFAULT_THEME : undefined;
}

// --- Binding a field (CANVAS-TOKEN-014) ----------------------------------------------------

/** The kind of token a design-panel property takes, or undefined when none. */
export function propertyKind(property: string): TokenKind | undefined {
  const p = property.trim().toLowerCase();
  if (
    p === 'color' ||
    p === 'fill' ||
    p === 'stroke' ||
    p === 'background' ||
    p === 'background-color' ||
    p === 'outline-color' ||
    /^border(-(top|right|bottom|left|block|inline)(-(start|end))?)?-color$/.test(p)
  )
    return 'color';
  if (p === 'opacity') return 'opacity';
  if (/^border(-(top|bottom|start|end)-(left|right|start|end))?-radius$/.test(p)) return 'radius';
  if (/^(padding|margin|inset)(-(top|right|bottom|left|block|inline)(-(start|end))?)?$/.test(p))
    return 'spacing';
  if (p === 'gap' || p === 'row-gap' || p === 'column-gap') return 'spacing';
  if (p === 'top' || p === 'right' || p === 'bottom' || p === 'left') return 'spacing';
  if (p === 'font-family') return 'fontFamily';
  if (p === 'font-weight') return 'fontWeight';
  if (p === 'font-size') return 'fontSize';
  if (p === 'line-height') return 'lineHeight';
  if (p === 'letter-spacing') return 'letterSpacing';
  return undefined;
}

const VAR = /^var\(\s*(--[a-zA-Z0-9_-]+)\s*(?:,[^]*)?\)$/;

/** The token a value is bound to: the name when the whole value is `var(--name)`. */
export function boundName(value: string | null | undefined): string | undefined {
  const match = VAR.exec((value ?? '').trim());
  return match?.[1];
}

/**
 * The token a shorthand's longhands are bound to: the name when every one of them names the
 * same token (`border-radius` written as four `var(--radius-1)`), else undefined.
 */
export function boundShorthand(values: readonly (string | null | undefined)[]): string | undefined {
  const names = new Set(values.map(boundName));
  if (names.size !== 1) return undefined;
  return [...names][0];
}

/** The tokens a field's list offers: the tab's of its kind, each with its value under a theme. */
export function fieldTokens(
  canvas: Canvas,
  kind: TokenKind,
  theme: string | null,
): { token: Token; value: string }[] {
  return canvas
    .tokens()
    .filter((t) => t.kind === kind)
    .map((token) => ({
      token,
      value: canvas.resolveToken(token.name, theme ?? undefined) ?? token.value,
    }));
}

/** The value Unlink writes back: the token's value resolved under the frame's theme. */
export function unlinkedValue(canvas: Canvas, name: string, theme: string | null): string | null {
  return canvas.resolveToken(name, theme ?? undefined);
}

/** The `var()` a binding writes. */
export const varOf = (name: string) => `var(${name.startsWith('--') ? name : `--${name}`})`;

/**
 * Creating a token from a field's value and binding the field: one batch of `createToken`, then
 * the field's style write with `var(--name)`.
 */
export function createAndBind(
  id: string,
  name: string,
  kind: TokenKind,
  value: string,
  write: (bound: string) => Op[],
): Op[] {
  const created: Op = { type: 'createToken', id, name, kind, value };
  const normal = normalName(name);
  return [created, ...write(varOf(normal))];
}

/** A token name as the engine normalizes it (CANVAS-TOKEN-001): trimmed, spaces `-`, with `--`. */
export function normalName(name: string): string {
  const trimmed = name.trim().replace(/\s+/g, '-');
  return trimmed.startsWith('--') ? trimmed : `--${trimmed}`;
}
