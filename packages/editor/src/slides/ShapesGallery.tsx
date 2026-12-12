// Insert › Shapes and Home › Shapes (SLIDES-RIBBON-002, -003): PowerPoint's gallery by group,
// each tile the preset's outline as the engine draws it. Choosing one waits for a drag (or a
// click) on the slide to draw it.
import { Deck, type Op } from '@usual-office/core/slides';

import { Icon } from '../editor/ribbon/Icon.tsx';
import { Tiles } from '../editor/ribbon/controls.tsx';
import type { MenuEntry } from '../editor/ribbon/menu.tsx';
import { measure } from './measure.ts';

/** The Lines tools: each line, then with an arrow at its end, then at both ends. */
const LINES = ['line', 'bentConnector3', 'curvedConnector3'].flatMap((g) => [
  g,
  `${g}:arrow`,
  `${g}:double`,
]);

/** PowerPoint for the web's first section, Shapes: the ones most used. */
const SHAPES = [
  'textBox',
  'rect',
  'roundRect',
  'ellipse',
  'wedgeRoundRectCallout',
  'star5',
  'triangle',
  'can',
  'cube',
  'line',
  'line:arrow',
  'line:double',
  'rightArrow',
  'downArrow',
  'leftArrow',
  'upArrow',
  'upDownArrow',
  'leftRightArrow',
];

const GROUPS: readonly (readonly [string, readonly string[]])[] = [
  ['Shapes', SHAPES],
  ['Lines', LINES],
  [
    'Rectangles',
    [
      'rect',
      'roundRect',
      'snip1Rect',
      'snip2SameRect',
      'snip2DiagRect',
      'snipRoundRect',
      'round1Rect',
      'round2SameRect',
      'round2DiagRect',
    ],
  ],
  [
    'Basic Shapes',
    [
      'textBox',
      'ellipse',
      'triangle',
      'rtTriangle',
      'parallelogram',
      'trapezoid',
      'diamond',
      'pentagon',
      'hexagon',
      'heptagon',
      'octagon',
      'decagon',
      'dodecagon',
      'pie',
      'chord',
      'teardrop',
      'frame',
      'halfFrame',
      'corner',
      'diagStripe',
      'plus',
      'plaque',
      'can',
      'cube',
      'bevel',
      'donut',
      'noSmoking',
      'blockArc',
      'foldedCorner',
      'smileyFace',
      'heart',
      'lightningBolt',
      'sun',
      'moon',
      'cloud',
      'arc',
      'bracketPair',
      'bracePair',
      'leftBracket',
      'rightBracket',
      'leftBrace',
      'rightBrace',
    ],
  ],
  [
    'Block Arrows',
    [
      'rightArrow',
      'leftArrow',
      'upArrow',
      'downArrow',
      'leftRightArrow',
      'upDownArrow',
      'quadArrow',
      'leftRightUpArrow',
      'bentArrow',
      'uturnArrow',
      'leftUpArrow',
      'bentUpArrow',
      'curvedRightArrow',
      'curvedLeftArrow',
      'curvedUpArrow',
      'curvedDownArrow',
      'stripedRightArrow',
      'notchedRightArrow',
      'homePlate',
      'chevron',
      'rightArrowCallout',
      'downArrowCallout',
      'leftArrowCallout',
      'upArrowCallout',
      'leftRightArrowCallout',
      'quadArrowCallout',
      'circularArrow',
    ],
  ],
  [
    'Equation Shapes',
    ['mathPlus', 'mathMinus', 'mathMultiply', 'mathDivide', 'mathEqual', 'mathNotEqual'],
  ],
  [
    'Flowchart',
    [
      'flowChartProcess',
      'flowChartAlternateProcess',
      'flowChartDecision',
      'flowChartInputOutput',
      'flowChartPredefinedProcess',
      'flowChartInternalStorage',
      'flowChartDocument',
      'flowChartMultidocument',
      'flowChartTerminator',
      'flowChartPreparation',
      'flowChartManualInput',
      'flowChartManualOperation',
      'flowChartConnector',
      'flowChartOffpageConnector',
      'flowChartPunchedCard',
      'flowChartPunchedTape',
      'flowChartSummingJunction',
      'flowChartOr',
      'flowChartCollate',
      'flowChartSort',
      'flowChartExtract',
      'flowChartMerge',
      'flowChartOnlineStorage',
      'flowChartDelay',
      'flowChartMagneticTape',
      'flowChartMagneticDisk',
      'flowChartMagneticDrum',
      'flowChartDisplay',
    ],
  ],
  [
    'Stars and Banners',
    [
      'irregularSeal1',
      'irregularSeal2',
      'star4',
      'star5',
      'star6',
      'star7',
      'star8',
      'star10',
      'star12',
      'star16',
      'star24',
      'star32',
      'ribbon2',
      'ribbon',
      'ellipseRibbon2',
      'ellipseRibbon',
      'verticalScroll',
      'horizontalScroll',
      'wave',
      'doubleWave',
    ],
  ],
  [
    'Callouts',
    [
      'wedgeRectCallout',
      'wedgeRoundRectCallout',
      'wedgeEllipseCallout',
      'cloudCallout',
      'borderCallout1',
      'borderCallout2',
      'borderCallout3',
      'accentCallout1',
      'accentCallout2',
      'accentCallout3',
      'callout1',
      'callout2',
      'callout3',
      'accentBorderCallout1',
      'accentBorderCallout2',
      'accentBorderCallout3',
    ],
  ],
];

/** PowerPoint's names, where the preset's own does not read as one. */
const NAMES: Record<string, string> = {
  line: 'Line',
  'line:arrow': 'Line Arrow',
  'line:double': 'Double Arrow',
  bentConnector3: 'Elbow',
  'bentConnector3:arrow': 'Elbow Arrow',
  'bentConnector3:double': 'Elbow Double-Arrow',
  curvedConnector3: 'Curved',
  'curvedConnector3:arrow': 'Curved Arrow',
  'curvedConnector3:double': 'Curved Double-Arrow',
  rect: 'Rectangle',
  roundRect: 'Rectangle: Rounded Corners',
  snip1Rect: 'Rectangle: Single Corner Snipped',
  snip2SameRect: 'Rectangle: Top Corners Snipped',
  snip2DiagRect: 'Rectangle: Diagonal Corners Snipped',
  snipRoundRect: 'Rectangle: Top Corners One Rounded and One Snipped',
  round1Rect: 'Rectangle: Single Corner Rounded',
  round2SameRect: 'Rectangle: Top Corners Rounded',
  round2DiagRect: 'Rectangle: Diagonal Corners Rounded',
  textBox: 'Text Box',
  ellipse: 'Oval',
  triangle: 'Isosceles Triangle',
  rtTriangle: 'Right Triangle',
  plus: 'Cross',
  corner: 'L-Shape',
  diagStripe: 'Diagonal Stripe',
  can: 'Cylinder',
  noSmoking: '"No" Symbol',
  bracketPair: 'Double Bracket',
  bracePair: 'Double Brace',
  homePlate: 'Arrow: Pentagon',
  irregularSeal1: 'Explosion: 8 Points',
  irregularSeal2: 'Explosion: 14 Points',
  ribbon2: 'Ribbon: Tilted Up',
  ribbon: 'Ribbon: Tilted Down',
  ellipseRibbon2: 'Ribbon: Curved and Tilted Up',
  ellipseRibbon: 'Ribbon: Curved and Tilted Down',
  wedgeRectCallout: 'Speech Bubble: Rectangle',
  wedgeRoundRectCallout: 'Speech Bubble: Rectangle with Corners Rounded',
  wedgeEllipseCallout: 'Speech Bubble: Oval',
  cloudCallout: 'Thought Bubble: Cloud',
};

export function shapeName(preset: string): string {
  const known = NAMES[preset];
  if (known) return known;
  const words = preset
    .replace(/^flowChart/, 'Flowchart: ')
    .replace(/^math/, '')
    .replace(/^star(\d+)$/, 'Star: $1 Points')
    .replace(/([a-z])([A-Z0-9])/g, '$1 $2');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const TILE = { width: 20, height: 20 };
// Shared by every editor on the page: the engine's shapes, the same for every one.
let outlines: Map<string, string[]> | undefined;

/** Each preset's outline in a 20 × 20 box, drawn once by a deck of its own. */
function outlinesOf(): Map<string, string[]> {
  if (outlines) return outlines;
  const found = new Map<string, string[]>();
  const deck = Deck.create();
  try {
    const presets = [
      ...new Set(GROUPS.flatMap(([, list]) => list).filter((p) => !p.includes(':'))),
    ].filter((p) => p !== 'textBox');
    const ops: Op[] = presets.map((geometry, i) => ({
      type: 'addShape',
      id: `g${i}`,
      on: 's1',
      kind: 'shape',
      geometry,
      x: 0,
      y: 0,
      ...TILE,
    }));
    deck.apply(ops, { author: { id: 'gallery', kind: 'person', name: '' }, at: 0 } as never);
    const list = deck.displayList('s1', measure);
    for (const item of list.items) {
      if (item.type !== 'path' || !item.id.startsWith('g')) continue;
      const preset = presets[Number(item.id.slice(1))];
      if (preset) found.set(preset, [...(found.get(preset) ?? []), item.d]);
    }
  } catch {
    // Tiles without outlines: their names still show.
  } finally {
    deck.free();
  }
  outlines = found;
  return found;
}

/** An arrowhead at (x, y) pointing along (dx, dy). */
function head(x: number, y: number, dx: number, dy: number): string {
  const l = Math.hypot(dx, dy);
  const [ux, uy] = [dx / l, dy / l];
  const [bx, by] = [x - ux * 5, y - uy * 5];
  return `M${x} ${y}L${bx - uy * 2.5} ${by + ux * 2.5}L${bx + uy * 2.5} ${by - ux * 2.5}Z`;
}

/** A line tool's tile: its path from the bottom left to the top right, with its arrowheads. */
function LineTile({ tool }: { tool: string }) {
  const [geometry, ends] = tool.split(':');
  const d =
    geometry === 'bentConnector3'
      ? 'M2 18H10V2H18'
      : geometry === 'curvedConnector3'
        ? 'M2 18C10 18 10 2 18 2'
        : 'M2 18L18 2';
  const [ex, ey, sx, sy] = geometry === 'line' ? [1, -1, -1, 1] : [1, 0, -1, 0];
  return (
    <svg viewBox="-1 -1 22 22" width="16" height="16" aria-hidden="true">
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.1" />
      {ends && <path d={head(18, 2, ex, ey)} fill="currentColor" />}
      {ends === 'double' && <path d={head(2, 18, sx, sy)} fill="currentColor" />}
    </svg>
  );
}

function Tile({ preset }: { preset: string }) {
  if (preset === 'textBox') return <Icon icon="insert:text-box" />;
  if (LINES.includes(preset)) return <LineTile tool={preset} />;
  const paths = outlinesOf().get(preset) ?? [];
  return (
    <svg viewBox="-1 -1 22 22" width="16" height="16" aria-hidden="true">
      {paths.map((d, i) => (
        <path key={i} d={d} fill="none" stroke="currentColor" strokeWidth="1.1" />
      ))}
    </svg>
  );
}

/**
 * The Shapes gallery's sections. Change Shape's has no Shapes or Lines section and no Text Box,
 * as PowerPoint for the web's.
 */
export function shapeEntries(
  onPick: (preset: string) => void,
  { change = false }: { change?: boolean } = {},
): MenuEntry[] {
  const groups = change
    ? GROUPS.filter(([title]) => title !== 'Shapes' && title !== 'Lines').map(
        ([title, presets]) => [title, presets.filter((p) => p !== 'textBox')] as const,
      )
    : GROUPS;
  return groups.flatMap(([title, presets]): MenuEntry[] => [
    { type: 'heading', label: title },
    {
      type: 'custom',
      label: title,
      render: () => (
        <Tiles
          label={title}
          items={[...presets]}
          columns={12}
          className="sl-shape-tiles"
          name={shapeName}
          render={(preset) => <Tile preset={preset} />}
          onPick={(preset) => onPick(preset)}
        />
      ),
    },
  ]);
}
