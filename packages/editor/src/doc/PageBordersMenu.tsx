// Layout › Page Borders (DOCS-LAYOUT-007), as Word's: a menu, not a dialog. Its top row turns
// the box or each edge on and off at once; Weight, Style, Color and Apply to change the line
// in place; Remove Page Border takes it off. The dialog, for shadows, 3-D and distances, is
// "More Border Options…".

import type { DocBorder, DocBorderSide, DocBorderStyle } from '@usual-office/core/docs';

import { openDialog } from '../editor/ribbon/hosts.tsx';
import { Icon } from '../editor/ribbon/Icon.tsx';
import type { MenuEntry } from '../editor/ribbon/menu.tsx';
import { PageBorders } from './DocLayoutDialogs.tsx';
import { wordColorEntries } from './menus.tsx';
import type { LayoutPageChanges } from './pageSetup.ts';

const SIDES: readonly DocBorderSide[] = ['top', 'left', 'bottom', 'right'];

/** A new border, as Word's: a single black line of ½ pt, 24 pt from the paper's edge. */
const NEW_BORDER: DocBorder = { style: 'single', color: '#000000', width: 0.5, offset: 24 };

/** Word's weights, in points. */
const WEIGHTS: readonly [number, string][] = [
  [0.25, '¼ pt'],
  [0.5, '½ pt'],
  [0.75, '¾ pt'],
  [1, '1 pt'],
  [1.5, '1 ½ pt'],
  [2.25, '2 ¼ pt'],
  [3, '3 pt'],
  [4.5, '4 ½ pt'],
  [6, '6 pt'],
];

const STYLES: readonly [DocBorderStyle, string][] = [
  ['single', 'Single'],
  ['double', 'Double'],
  ['dashed', 'Dashed'],
  ['dotted', 'Dotted'],
];

const APPLY: readonly [NonNullable<DocBorder['display']> | undefined, string][] = [
  [undefined, 'Whole document'],
  ['firstPage', 'First page only'],
  ['notFirstPage', 'All except first page'],
];

const EDGES: readonly { name: string; icon: string; sides: readonly DocBorderSide[] }[] = [
  { name: 'Box', icon: 'border-outside', sides: SIDES },
  { name: 'Top Border', icon: 'border-top', sides: ['top'] },
  { name: 'Bottom Border', icon: 'border-bottom', sides: ['bottom'] },
  { name: 'Left Border', icon: 'border-left', sides: ['left'] },
  { name: 'Right Border', icon: 'border-right', sides: ['right'] },
];

/** The edges a border is drawn on. */
export function borderSides(border: DocBorder | undefined): readonly DocBorderSide[] {
  if (!border) return [];
  return border.sides ?? SIDES;
}

/** The border with the given edges on or off; none left, no border. */
export function withSides(
  border: DocBorder | undefined,
  sides: readonly DocBorderSide[],
): DocBorder | null {
  const kept = SIDES.filter((side) => sides.includes(side));
  if (kept.length === 0) return null;
  const { sides: _sides, ...rest } = border ?? NEW_BORDER;
  return kept.length === SIDES.length ? rest : { ...rest, sides: kept };
}

/** An edge button: Box turns all four on (or off when they are); an edge turns itself. */
function toggled(border: DocBorder | undefined, edge: readonly DocBorderSide[]) {
  const now = borderSides(border);
  if (edge.length === SIDES.length)
    return withSides(border, now.length === SIDES.length ? [] : SIDES);
  const side = edge[0];
  return withSides(
    border,
    now.includes(side as DocBorderSide) ? now.filter((s) => s !== side) : [...now, ...edge],
  );
}

function Edges({
  border,
  setPage,
}: {
  border: DocBorder | undefined;
  setPage: (settings: LayoutPageChanges) => boolean;
}) {
  const sides = borderSides(border);
  return (
    <div className="doc-border-edges" role="group" aria-label="Border edges">
      {EDGES.map(({ name, icon, sides: edge }) => {
        const pressed = edge.every((side) => sides.includes(side));
        return (
          <button
            key={name}
            type="button"
            className="x-btn"
            aria-label={name}
            aria-pressed={pressed}
            data-tip={name}
            onClick={() => setPage({ border: toggled(border, edge) })}
          >
            <Icon icon={icon} />
          </button>
        );
      })}
    </div>
  );
}

export function pageBordersMenu(
  border: DocBorder | undefined,
  setPage: (settings: LayoutPageChanges) => boolean,
): MenuEntry[] {
  /** A change to the line; with no border yet, a box with it. */
  const change = (next: Partial<DocBorder>) =>
    setPage({ border: { ...(border ?? NEW_BORDER), ...next } });
  const line = border ?? NEW_BORDER;
  return [
    { type: 'heading', label: 'Border Options' },
    {
      type: 'custom',
      label: 'Border edges',
      render: () => <Edges border={border} setPage={setPage} />,
    },
    { type: 'divider' },
    {
      label: 'Weight',
      icon: 'border-thick-box',
      submenu: () =>
        WEIGHTS.map(([width, label]) => ({
          label,
          checked: border !== undefined && line.width === width,
          run: () => change({ width }),
        })),
    },
    {
      label: 'Style',
      icon: 'border-style',
      submenu: () =>
        STYLES.map(([style, label]) => ({
          label,
          checked: border !== undefined && line.style === style,
          run: () => change({ style }),
        })),
    },
    {
      label: 'Color',
      icon: 'border-color',
      submenu: () =>
        wordColorEntries((color) => change({ color: color ?? '#000000' }), {
          title: 'Border Color',
          none: 'Automatic',
          value: border?.color,
        }),
    },
    {
      label: 'Apply to',
      icon: 'doc:one-page',
      submenu: () =>
        APPLY.map(([display, label]) => ({
          label,
          checked: border !== undefined && border.display === display,
          disabled: border === undefined,
          run: () => {
            if (!border) return;
            const { display: _display, ...rest } = border;
            setPage({ border: display === undefined ? rest : { ...rest, display } });
          },
        })),
    },
    { type: 'divider' },
    {
      label: 'More Border Options…',
      run: () =>
        openDialog((close) => <PageBorders border={border} setPage={setPage} close={close} />),
    },
    {
      label: 'Remove Page Border',
      icon: 'insert:delete',
      disabled: border === undefined,
      run: () => setPage({ border: null }),
    },
  ];
}
