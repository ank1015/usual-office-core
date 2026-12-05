import {
  formatNumber,
  type Border,
  type ConditionalEffect,
  type FormatPatch,
  type IconSet,
  type Threshold,
} from '@usual-office/core/sheets';

import { ConditionalIcon } from '../ConditionalIcon.tsx';

export const BARS = [
  ['Blue', '#638ec6'],
  ['Green', '#63be7b'],
  ['Red', '#f8696b'],
  ['Orange', '#ffb628'],
  ['Light Blue', '#008aef'],
  ['Purple', '#9b59b6'],
] as const;

export const BAR_FILLS = [
  { label: 'Gradient Fill', gradient: true },
  { label: 'Solid Fill', gradient: false },
];

export const barName = (name: string, gradient: boolean) =>
  `${gradient ? '' : 'Solid '}${name} Data Bar`;
export const barPreset = (color: string, gradient: boolean) =>
  ({ type: 'dataBar', color, ...(gradient ? { gradient } : {}) }) satisfies ConditionalEffect;

// Excel names and draws the high value first. The engine takes its stops from minimum to maximum.
type ScaleChoice = [name: string, colors: string[]];

export const SCALES: [ScaleChoice, ...ScaleChoice[]] = [
  ['Green - Yellow - Red Color Scale', ['#63be7b', '#ffeb84', '#f8696b']],
  ['Red - Yellow - Green Color Scale', ['#f8696b', '#ffeb84', '#63be7b']],
  ['Green - White - Red Color Scale', ['#63be7b', '#fcfcff', '#f8696b']],
  ['Red - White - Green Color Scale', ['#f8696b', '#fcfcff', '#63be7b']],
  ['Blue - White - Red Color Scale', ['#5a8ac6', '#fcfcff', '#f8696b']],
  ['Red - White - Blue Color Scale', ['#f8696b', '#fcfcff', '#5a8ac6']],
  ['White - Red Color Scale', ['#fcfcff', '#f8696b']],
  ['Red - White Color Scale', ['#f8696b', '#fcfcff']],
  ['Green - White Color Scale', ['#63be7b', '#fcfcff']],
  ['White - Green Color Scale', ['#fcfcff', '#63be7b']],
  ['Green - Yellow Color Scale', ['#63be7b', '#ffef9c']],
  ['Yellow - Green Color Scale', ['#ffef9c', '#63be7b']],
];

export function scalePreset(
  highToLow: string[],
): Extract<ConditionalEffect, { type: 'colorScale' }> {
  return {
    type: 'colorScale',
    stops: highToLow.toReversed().map((color, i) => ({
      color,
      at:
        i === 0
          ? { type: 'min' }
          : i === highToLow.length - 1
            ? { type: 'max' }
            : { type: 'percentile', value: 50 },
    })),
  };
}

type IconChoice = [set: IconSet, name: string, count: number];

export const ICON_GROUPS: [string, IconChoice[]][] = [
  [
    'Directional',
    [
      ['threeArrows', '3 Arrows (Colored)', 3],
      ['threeArrowsGray', '3 Arrows (Gray)', 3],
      ['threeTriangles', '3 Triangles', 3],
      ['fourArrows', '4 Arrows (Colored)', 4],
      ['fourArrowsGray', '4 Arrows (Gray)', 4],
      ['fiveArrows', '5 Arrows (Colored)', 5],
      ['fiveArrowsGray', '5 Arrows (Gray)', 5],
    ],
  ],
  [
    'Shapes',
    [
      ['threeTrafficLights', '3 Traffic Lights (Unrimmed)', 3],
      ['threeTrafficLightsRimmed', '3 Traffic Lights (Rimmed)', 3],
      ['threeSigns', '3 Signs', 3],
      ['fourTrafficLights', '4 Traffic Lights', 4],
      ['fourRedToBlack', 'Red To Black', 4],
    ],
  ],
  [
    'Indicators',
    [
      ['threeSymbolsCircled', '3 Symbols (Circled)', 3],
      ['threeSymbols', '3 Symbols (Uncircled)', 3],
      ['threeFlags', '3 Flags', 3],
    ],
  ],
  [
    'Ratings',
    [
      ['threeStars', '3 Stars', 3],
      ['fourRatings', '4 Ratings', 4],
      ['fiveQuarters', '5 Quarters', 5],
      ['fiveRatings', '5 Ratings', 5],
      ['fiveBoxes', '5 Boxes', 5],
    ],
  ],
];

export const ICON_SETS = ICON_GROUPS.flatMap(([, items]) => items);

export function iconPreset(
  set: IconSet,
  count: number,
): Extract<ConditionalEffect, { type: 'icons' }> {
  const thresholds = Array.from({ length: count - 1 }, (_, i): Threshold => ({
    type: 'percent',
    value: Math.round(((i + 1) * 100) / count),
  }));
  return { type: 'icons', set, thresholds, reverse: false };
}

export function barFill(color: string, gradient: boolean, negative = false) {
  return gradient
    ? `linear-gradient(${negative ? 'to left' : 'to right'}, ${color}, color-mix(in srgb, ${color} 12%, white))`
    : color;
}

export function BarPreview({ color, gradient }: { color: string; gradient: boolean }) {
  return (
    <span className="cf-bar-preview" aria-hidden="true">
      {[90, 60, 30].map((width) => (
        <span
          key={width}
          style={{
            width: `${width}%`,
            background: barFill(color, gradient),
            border: gradient ? `1px solid ${color}` : undefined,
          }}
        />
      ))}
    </span>
  );
}

export function ScalePreview({ colors }: { colors: string[] }) {
  return (
    <span
      className="cf-scale-preview"
      aria-hidden="true"
      style={{ background: `linear-gradient(${colors.join(', ')})` }}
    />
  );
}

export function IconPreview({
  set,
  count,
  reverse = false,
}: {
  set: IconSet;
  count: number;
  reverse?: boolean;
}) {
  return (
    <span className="cf-icon-preview" aria-hidden="true">
      {Array.from({ length: count }, (_, position) => {
        const index = reverse ? position : count - position - 1;
        return <ConditionalIcon key={index} icon={{ set, index }} />;
      })}
    </span>
  );
}

export function borderStroke(border: Border) {
  const { style, color } = border;
  if (style === 'solidMedium') return `2px solid ${color}`;
  if (style === 'solidThick') return `3px solid ${color}`;
  return `${style === 'double' ? 3 : 1}px ${style} ${color}`;
}

export function FormatPreview({
  format,
  border,
  sample = 'Aa',
}: {
  format: FormatPatch;
  border?: Border | undefined;
  sample?: string;
}) {
  return (
    <span
      className="cf-format-preview"
      aria-hidden="true"
      style={{
        background: format.fillColor ?? undefined,
        color: format.textColor ?? undefined,
        fontWeight: format.bold ? 600 : undefined,
        fontStyle: format.italic ? 'italic' : undefined,
        textDecorationLine: [
          format.underline || format.doubleUnderline ? 'underline' : '',
          format.strikethrough ? 'line-through' : '',
        ]
          .filter(Boolean)
          .join(' '),
        textDecorationStyle: format.doubleUnderline ? 'double' : undefined,
        border: border ? borderStroke(border) : undefined,
      }}
    >
      {sample}
      {format.numberFormat ? ` ${formatNumber(1234.5, format.numberFormat).text}` : ''}
    </span>
  );
}
