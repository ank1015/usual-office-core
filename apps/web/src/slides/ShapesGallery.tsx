// Insert › Shapes and Home › Shapes (SLIDES-RIBBON-002, -003): PowerPoint's gallery by group,
// each tile the preset's outline as the engine draws it. Choosing one waits for a drag (or a
// click) on the slide to draw it.
import { Deck, type Op } from '@usual-office/core/slides';

import { Icon } from '../editor/ribbon/Icon.tsx';
import { Tiles } from '../editor/ribbon/controls.tsx';
import type { MenuEntry } from '../editor/ribbon/menu.tsx';
import { measure } from './measure.ts';

const GROUPS: readonly (readonly [string, readonly string[]])[] = [
  ['Lines', ['line', 'straightConnector1', 'bentConnector3', 'curvedConnector3']],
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
  straightConnector1: 'Line Arrow',
  bentConnector3: 'Connector: Elbow',
  curvedConnector3: 'Connector: Curved',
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
let outlines: Map<string, string[]> | undefined;

/** Each preset's outline in a 20 × 20 box, drawn once by a deck of its own. */
function outlinesOf(): Map<string, string[]> {
  if (outlines) return outlines;
  const found = new Map<string, string[]>();
  const deck = Deck.create();
  try {
    const presets = GROUPS.flatMap(([, list]) => list).filter((p) => p !== 'textBox');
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

function Tile({ preset }: { preset: string }) {
  if (preset === 'textBox') return <Icon icon="insert:text-box" />;
  const paths = outlinesOf().get(preset) ?? [];
  return (
    <svg viewBox="-1 -1 22 22" width="16" height="16" aria-hidden="true">
      {paths.map((d, i) => (
        <path key={i} d={d} fill="none" stroke="currentColor" strokeWidth="1.1" />
      ))}
    </svg>
  );
}

export function shapeEntries(onPick: (preset: string) => void): MenuEntry[] {
  return GROUPS.flatMap(([title, presets]): MenuEntry[] => [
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
