/** A font family as a single CSS string, including names containing quotes or line breaks. */
export function cssFontName(font: string): string {
  return `"${font.replace(/["\\\n\r\f]/g, (c) =>
    c === '"' || c === '\\' ? `\\${c}` : `\\${c.charCodeAt(0).toString(16)} `,
  )}"`;
}
