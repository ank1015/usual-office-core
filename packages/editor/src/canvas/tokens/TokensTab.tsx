// The left sidebar's Tokens tab (CANVAS-TOKEN-013), as Figma's variables: the themes, then a
// table of the tokens by kind with a column of values per theme. Picking a theme switches the
// selected frames (else every frame on the page) to it in one step.

import type { Theme, Token, TokenKind } from '@usual-office/core/canvas';
import { useMemo, useRef, useState } from 'react';

import type { MenuEntry } from '../../editor/ribbon/menu.tsx';
import { useCanvasThemes, useCanvasTokens, usePageFrames } from '../mirror.ts';
import { type CanvasSession, type CanvasView, useCanvasView } from '../session.ts';
import { useContextMenu } from '../shell/ContextMenu.tsx';
import type { SlotProps } from '../slots.tsx';
import { newId } from '../stage/frames.ts';
import { IconButton, Section } from '../ui/index.ts';
import { exportMenu } from './exports.tsx';
import { Swatch, TokenGlyph } from './glyphs.tsx';
import {
  DEFAULT_THEME,
  KINDS,
  nextThemeName,
  pickThemeOps,
  shownName,
  themeValue,
} from './logic.ts';
import { openTokenDialog } from './TokenDialog.tsx';
import './tokens.css';

const selectViewing = (v: { mode: string }) => v.mode === 'viewing';

const MAX_THEMES = 8;

/** The menu of the eleven kinds in their three groups. */
function kindMenu(session: CanvasSession): MenuEntry[] {
  const out: MenuEntry[] = [];
  for (const group of ['Surface', 'Layout', 'Type'] as const) {
    if (out.length) out.push({ type: 'divider' });
    out.push({ type: 'heading', label: group });
    for (const info of KINDS.filter((k) => k.group === group))
      out.push({
        label: info.label,
        icon: <TokenGlyph name={info.kind} />,
        run: () => openTokenDialog(session, info.kind),
      });
  }
  return out;
}

/** `name-copy`, `name-copy-2`, … the first no token has. */
function copyName(tokens: readonly Token[], name: string): string {
  const taken = new Set(tokens.map((t) => t.name));
  if (!taken.has(`${name}-copy`)) return `${name}-copy`;
  for (let n = 2; ; n++) if (!taken.has(`${name}-copy-${n}`)) return `${name}-copy-${n}`;
}

function ValueCell({ token, theme, picked }: { token: Token; theme: string; picked: boolean }) {
  const { value, inherited } = themeValue(token, theme);
  return (
    <td
      className="tk-cell"
      data-inherited={inherited || undefined}
      data-picked={picked || undefined}
    >
      <span className="tk-cell-value">
        {token.kind === 'color' && !value.startsWith('var(') ? <Swatch color={value} /> : null}
        <span className="tk-cell-text">{value}</span>
      </span>
    </td>
  );
}

function ThemesSection({
  session,
  themes,
  picked,
  pick,
}: {
  session: CanvasSession;
  themes: readonly Theme[];
  picked: string;
  pick: (theme: string) => void;
}) {
  const { canvas } = session;
  const [renaming, setRenaming] = useState<string>();
  const menu = useContextMenu();
  const rows = [{ id: DEFAULT_THEME, name: 'default' }, ...themes];

  const rename = (theme: string, value: string) => {
    const name = value.trim();
    const old = themes.find((t) => t.id === theme)?.name;
    setRenaming(undefined);
    if (name && name !== old) session.apply({ type: 'renameTheme', theme, name });
  };

  return (
    <Section
      title="Themes"
      actions={
        <IconButton
          icon="canvas:add"
          label="Add Theme"
          disabled={session.viewing || themes.length >= MAX_THEMES}
          onClick={() => {
            const id = newId('th');
            if (session.apply({ type: 'createTheme', id, name: nextThemeName(canvas) }))
              setRenaming(id);
          }}
        />
      }
    >
      <div className="tk-themes" role="listbox" aria-label="Themes">
        {rows.map((t) => (
          <div
            key={t.id}
            className="cv-page-row tk-theme-row"
            role="option"
            aria-selected={t.id === picked}
            tabIndex={t.id === picked ? 0 : -1}
            onClick={() => renaming !== t.id && pick(t.id)}
            onKeyDown={(e) => {
              if (renaming) return;
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                pick(t.id);
              }
              if (e.key === 'F2' && t.id !== DEFAULT_THEME && !session.viewing) setRenaming(t.id);
            }}
            onDoubleClick={() => {
              if (t.id !== DEFAULT_THEME && !session.viewing) setRenaming(t.id);
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (t.id === DEFAULT_THEME) return;
              menu.open(e, [
                { label: 'Rename', disabled: session.viewing, run: () => setRenaming(t.id) },
                {
                  label: 'Delete',
                  disabled: session.viewing,
                  run: () => session.apply({ type: 'deleteTheme', theme: t.id }),
                },
              ]);
            }}
          >
            <span className="tk-tick">{t.id === picked ? <TokenGlyph name="tick" /> : null}</span>
            {renaming === t.id ? (
              <input
                className="cv-rename"
                aria-label="Theme name"
                defaultValue={t.name}
                maxLength={32}
                autoFocus
                onFocus={(e) => e.currentTarget.select()}
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter') rename(t.id, e.currentTarget.value);
                  else if (e.key === 'Escape') setRenaming(undefined);
                }}
                onBlur={(e) => renaming === t.id && rename(t.id, e.currentTarget.value)}
              />
            ) : (
              <span className="cv-row-name">{t.name}</span>
            )}
          </div>
        ))}
      </div>
      {menu.element}
    </Section>
  );
}

function TokensSection({
  session,
  themes,
  picked,
}: {
  session: CanvasSession;
  themes: readonly Theme[];
  picked: string;
}) {
  const tokens = useCanvasTokens(session);
  const groups = useMemo(
    () =>
      KINDS.map((info) => ({
        info,
        tokens: tokens.filter((t) => t.kind === info.kind),
      })).filter((g) => g.tokens.length > 0),
    [tokens],
  );
  const [folded, setFolded] = useState<ReadonlySet<TokenKind>>(new Set());
  const add = useRef<HTMLButtonElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const menu = useContextMenu();
  const columns = useMemo(() => [{ id: DEFAULT_THEME, name: 'default' }, ...themes], [themes]);

  const rowMenu = (token: Token): MenuEntry[] => [
    { label: 'Edit', run: () => openTokenDialog(session, token.kind, token) },
    {
      label: 'Duplicate',
      disabled: session.viewing,
      run: () =>
        session.apply({
          type: 'createToken',
          id: newId('t'),
          name: copyName(tokens, token.name),
          kind: token.kind,
          value: token.value,
          themes: Object.fromEntries(
            themes.flatMap((t) => {
              const { value, inherited } = themeValue(token, t.id);
              return inherited ? [] : [[t.id, value]];
            }),
          ),
          ...(token.description && { description: token.description }),
        }),
    },
    { type: 'divider' },
    {
      label: 'Delete',
      disabled: session.viewing,
      run: () => session.apply({ type: 'deleteToken', token: token.id }),
    },
  ];

  return (
    <Section
      title="Tokens"
      actions={
        <>
          <IconButton
            ref={more}
            icon="design:more"
            label="Token Options"
            onClick={() => {
              const r = more.current?.getBoundingClientRect();
              if (r) menu.open({ clientX: r.left, clientY: r.bottom }, exportMenu(session));
            }}
          />
          <IconButton
            ref={add}
            icon="canvas:add"
            label="Add Token"
            disabled={session.viewing}
            onClick={() => {
              const r = add.current?.getBoundingClientRect();
              if (r) menu.open({ clientX: r.left, clientY: r.bottom }, kindMenu(session));
            }}
          />
        </>
      }
    >
      {groups.length ? (
        <div className="tk-table-wrap">
          <table className="tk-table" aria-label="Tokens">
            <thead>
              <tr>
                <th scope="col" className="tk-name-col">
                  Name
                </th>
                {columns.map((c) => (
                  <th key={c.id} scope="col" data-picked={c.id === picked || undefined}>
                    {c.name}
                  </th>
                ))}
              </tr>
            </thead>
            {groups.map(({ info, tokens: groupTokens }) => {
              const closed = folded.has(info.kind);
              return (
                <tbody key={info.kind}>
                  <tr className="tk-group">
                    <th scope="rowgroup" colSpan={columns.length + 1}>
                      <button
                        type="button"
                        className="tk-group-button"
                        aria-expanded={!closed}
                        onClick={() =>
                          setFolded((f) => {
                            const next = new Set(f);
                            if (closed) next.delete(info.kind);
                            else next.add(info.kind);
                            return next;
                          })
                        }
                      >
                        <span className="tk-chevron" data-open={!closed || undefined}>
                          <TokenGlyph name="chevron" size={12} />
                        </span>
                        <TokenGlyph name={info.kind} />
                        <span>{info.label}</span>
                        <span className="tk-count">{groupTokens.length}</span>
                      </button>
                    </th>
                  </tr>
                  {closed
                    ? null
                    : groupTokens.map((token) => (
                        <tr
                          key={token.id}
                          className="tk-row"
                          tabIndex={0}
                          title={token.description || undefined}
                          onDoubleClick={() => openTokenDialog(session, token.kind, token)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') openTokenDialog(session, token.kind, token);
                          }}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            menu.open(e, rowMenu(token));
                          }}
                        >
                          <th scope="row" className="tk-name-col">
                            {shownName(token.name)}
                          </th>
                          {columns.map((c) => (
                            <ValueCell
                              key={c.id}
                              token={token}
                              theme={c.id}
                              picked={c.id === picked}
                            />
                          ))}
                        </tr>
                      ))}
                </tbody>
              );
            })}
          </table>
        </div>
      ) : undefined}
      {menu.element}
    </Section>
  );
}

const selectPage = (v: CanvasView) => v.page;
const selectSelection = (v: CanvasView) => v.selection;

export function TokensTab({ session }: SlotProps) {
  const page = useCanvasView(session, selectPage);
  // Viewing turns the editing controls off.
  useCanvasView(session, selectViewing);
  const selection = useCanvasView(session, selectSelection);
  const pageFrames = usePageFrames(session, page);
  const themes = useCanvasThemes(session);
  const { canvas, mirror } = session;
  const frames = selection.length
    ? [...selection]
    : pageFrames.filter((f) => !f.hidden).map((f) => f.id);
  const [chosen, setChosen] = useState(DEFAULT_THEME);
  const shown = (() => {
    if (frames.length === 0) return chosen;
    const seen = new Set(frames.map((f) => mirror.frameTheme(f) ?? DEFAULT_THEME));
    return seen.size === 1 ? [...seen][0] : undefined;
  })();
  const picked = shown !== undefined && themes.some((t) => t.id === shown) ? shown : DEFAULT_THEME;

  const pick = (theme: string) => {
    setChosen(theme);
    const ops = pickThemeOps(canvas, page, selection, theme);
    if (ops.length) session.apply(ops);
  };

  return (
    <div className="tk-tab">
      <ThemesSection
        session={session}
        themes={themes}
        picked={shown === undefined ? '' : picked}
        pick={pick}
      />
      <TokensSection session={session} themes={themes} picked={picked} />
    </div>
  );
}
