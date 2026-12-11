/** A ribbon command's ID: its tab and label, as `home.bold` or `insert.new-comment`. A
 * keyboard shortcut's is made the same way (`editor/shortcuts.ts`). */
export function commandId(tab: string, label: string): string {
  return `${slug(tab)}.${slug(label)}`;
}

function slug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}
