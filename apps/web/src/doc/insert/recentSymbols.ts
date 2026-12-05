const key = 'usual-office-recent-symbols';
export function recent(): string[] {
  try {
    return Array.from(localStorage.getItem(key) ?? '').slice(0, 16);
  } catch {
    return [];
  }
}
export function rememberSymbol(glyph: string) {
  try {
    localStorage.setItem(
      key,
      [glyph, ...recent().filter((s) => s !== glyph)].slice(0, 16).join(''),
    );
  } catch {
    /* Storage can be unavailable. */
  }
}
