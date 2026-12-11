import { currentProvider, fontKey, fontStatus } from '../../../fonts/provided.ts';
import { DEFAULT_FONT, fontStack, installedFonts } from '../../fonts.ts';
import type { MenuEntry } from '../menu.tsx';
import { GoogleFontList, googleFontPreview } from './GoogleFontList.tsx';

export const BODY_FONT = DEFAULT_FONT;
export const HEADINGS_FONT = 'Calibri Light';

// Shared by every editor on the page: the fonts the person used last, as Word's Recently Used
// Fonts are the person's, not a document's.
let recent: string[] = [];

export function rememberFont(font: string) {
  recent = [font, ...recent.filter((name) => name !== font)].slice(0, 6);
}

export function fontListEntries(
  isCurrent: (family: string) => boolean,
  onPick: (family: string) => void,
  query = '',
): MenuEntry[] {
  const search = fontKey(query);
  const local = new Set(installedFonts().map(fontKey));
  function section(title: string, fonts: readonly (readonly [string, string?])[]): MenuEntry[] {
    const items = fonts.filter(([name, note]) =>
      [name, note].some((value) => value?.toLowerCase().includes(search)),
    );
    if (items.length === 0) return [];
    return [
      { type: 'heading', label: title },
      ...items.map(([name, note]) => {
        const status = fontStatus(name);
        return {
          label: name,
          ariaLabel: note ? `${name} (${note})` : name,
          note,
          checked: isCurrent(name),
          ...(status === 'unloaded'
            ? { style: { fontFamily: fontStack(name) } }
            : googleFontPreview(name, status)),
          run: () => onPick(name),
        };
      }),
    ];
  }
  const entries = [
    ...section('Theme Fonts', [
      [HEADINGS_FONT, 'Headings'],
      [BODY_FONT, 'Body'],
    ]),
    ...section(
      'Most Recently Used',
      recent.map((name) => [name]),
    ),
    ...section(
      'All Fonts',
      installedFonts().map((name) => [name]),
    ),
  ];
  return [
    ...entries,
    {
      type: 'custom',
      label: currentProvider()?.name ?? 'Fonts',
      render: () => (
        <GoogleFontList
          query={search}
          local={local}
          hasLocalMatches={entries.length !== 0}
          isCurrent={isCurrent}
          onPick={onPick}
        />
      ),
    },
  ];
}
