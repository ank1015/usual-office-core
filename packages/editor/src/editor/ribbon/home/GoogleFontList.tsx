import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  type ProvidedFont,
  type FontCategory,
  type FontStatus,
  fontCatalogue,
  fontCategories,
  fontStatus,
} from '../../../fonts/provided.ts';
import { fontStack } from '../../fonts.ts';
import { Icon } from '../Icon.tsx';
import { MenuItemView, typeAhead, type MenuItemEntry } from '../menu.tsx';
import { useOptionalEditorHost } from '../../../host.tsx';

const ROW_HEIGHT = 32;
const OVERSCAN = 4;

export function googleFontPreview(family: string, status: FontStatus): Partial<MenuItemEntry> {
  if (status === 'loaded') return { style: { fontFamily: fontStack(family) } };
  const note =
    status === 'loading'
      ? 'Downloading…'
      : status === 'failed'
        ? 'Download failed'
        : status === 'disabled'
          ? 'Downloads off'
          : undefined;
  return {
    icon: (
      <Icon
        icon={
          status === 'loading'
            ? 'cloud-saving'
            : status === 'failed'
              ? 'cloud-failed'
              : 'layout:download'
        }
        size={16}
      />
    ),
    note,
    description: note,
    style: { fontFamily: 'var(--uo-x-font)' },
  };
}

export function GoogleFontList({
  query,
  local,
  hasLocalMatches,
  isCurrent,
  onPick,
}: {
  query: string;
  local: ReadonlySet<string>;
  hasLocalMatches: boolean;
  isCurrent: (family: string) => boolean;
  onPick: (family: string) => void;
}) {
  const provider = useOptionalEditorHost()?.services.fonts;
  const offered = provider !== undefined;
  const title = provider?.name ?? 'Fonts';
  const [catalogue, setCatalogue] = useState<ReadonlyMap<string, ProvidedFont> | null>();
  const [category, setCategory] = useState<FontCategory>();
  useEffect(() => {
    if (!offered) return;
    let active = true;
    void fontCatalogue(provider).then(
      (fonts) => {
        if (active) setCatalogue(fonts);
      },
      () => {
        if (active) setCatalogue(null);
      },
    );
    return () => {
      active = false;
    };
  }, [offered, provider]);

  const matching = Array.from(catalogue?.entries() ?? [])
    .filter(([name]) => !local.has(name) && name.includes(query))
    .map(([, font]) => font);
  if (query && hasLocalMatches && catalogue && matching.length === 0) return null;
  const fonts = category ? matching.filter((font) => font.category === category) : matching;

  return (
    <div role="group" aria-label={title} className="x-google-fonts">
      <div className="x-menu-heading" role="presentation">
        {title}
      </div>
      {catalogue ? (
        <div className="x-font-categories" role="group" aria-label={`${title} categories`}>
          {fontCategories.map((name) => (
            <button
              key={name}
              type="button"
              data-focusable=""
              tabIndex={-1}
              aria-pressed={name === category}
              onClick={() => setCategory(category === name ? undefined : name)}
            >
              {name}
            </button>
          ))}
        </div>
      ) : null}
      {fonts.length ? (
        <GoogleFontRows
          key={JSON.stringify([query, category])}
          fonts={fonts}
          isCurrent={isCurrent}
          onPick={onPick}
        />
      ) : (
        <div className="x-google-font-message" role="status">
          {catalogue === undefined
            ? 'Loading catalogue…'
            : catalogue === null
              ? 'Catalogue unavailable'
              : `No matching ${title}`}
        </div>
      )}
    </div>
  );
}

function GoogleFontRows({
  fonts,
  isCurrent,
  onPick,
}: {
  fonts: ProvidedFont[];
  isCurrent: (family: string) => boolean;
  onPick: (family: string) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  const focusNext = useRef<number>(undefined);
  const [focused, setFocused] = useState<number>();
  const [[start, end], setRange] = useState([0, 16]);

  // The same scroll container holds the theme, recent, local and Google Fonts rows.
  useLayoutEffect(() => {
    const rows = list.current;
    const menu = rows?.closest<HTMLElement>('[popover]');
    if (!rows || !menu) return;
    const update = () => {
      const top = menu.getBoundingClientRect().top - rows.getBoundingClientRect().top;
      const first = Math.max(0, Math.floor(top / ROW_HEIGHT) - OVERSCAN);
      const count = Math.ceil(menu.clientHeight / ROW_HEIGHT) + 2 * OVERSCAN;
      setRange((old) =>
        old[0] === first && old[1] === first + count ? old : [first, first + count],
      );
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(menu);
    menu.addEventListener('scroll', update, { passive: true });
    return () => {
      observer.disconnect();
      menu.removeEventListener('scroll', update);
    };
  }, []);

  const row = useCallback(
    (index: number) =>
      list.current?.querySelector<HTMLButtonElement>(`[data-font-row="${index}"] button`),
    [],
  );

  useLayoutEffect(() => {
    if (focused === undefined || focused !== focusNext.current) return;
    const button = row(focused);
    if (button) {
      focusNext.current = undefined;
      button.focus({ preventScroll: true });
    }
  }, [focused, row]);

  const indices = Array.from(
    { length: Math.max(0, Math.min(end, fonts.length) - start) },
    (_, i) => i + start,
  );
  // Retain the focused item when a pointer scroll moves it out of the rendered window.
  if (focused !== undefined && !indices.includes(focused)) indices.push(focused);
  return (
    <div ref={list} className="x-google-font-rows" style={{ height: fonts.length * ROW_HEIGHT }}>
      {indices
        .toSorted((a, b) => a - b)
        .map((index) => {
          const font = fonts[index];
          if (!font) return null;
          return (
            <div
              key={font.family}
              role="presentation"
              data-font-row={index}
              style={{ top: index * ROW_HEIGHT }}
              onFocus={() => setFocused(index)}
              onBlur={() => setFocused(undefined)}
              onKeyDown={(event) => {
                const next =
                  event.key === 'End'
                    ? fonts.length - 1
                    : event.key === 'ArrowDown'
                      ? index + 1
                      : event.key === 'ArrowUp'
                        ? index - 1
                        : list.current
                          ? typeAhead(
                              event,
                              list.current,
                              fonts.map((f) => f.family),
                              index,
                            )
                          : -1;
                if (next < 0 || next >= fonts.length) return;
                event.stopPropagation();
                event.preventDefault();
                const button = row(next);
                if (button) button.focus();
                else {
                  const rows = list.current;
                  const menu = rows?.closest<HTMLElement>('[popover]');
                  if (!rows || !menu) return;
                  focusNext.current = next;
                  menu.scrollTop +=
                    rows.getBoundingClientRect().top -
                    menu.getBoundingClientRect().top +
                    next * ROW_HEIGHT;
                  setFocused(next);
                }
              }}
            >
              <MenuItemView
                entry={{
                  label: font.family,
                  checked: isCurrent(font.family),
                  ...googleFontPreview(font.family, fontStatus(font.family)),
                  run: () => onPick(font.family),
                }}
              />
            </div>
          );
        })}
    </div>
  );
}
