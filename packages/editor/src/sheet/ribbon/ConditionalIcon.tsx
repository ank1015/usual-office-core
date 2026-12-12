import type { RuleIcon } from '@usual-office/core/sheets';
import type { ReactNode } from 'react';

const RED = '#d64541';
const YELLOW = '#eeb537';
const GREEN = '#61a743';
const GRAY = '#838383';
const DARK = '#222';
const STAR = '8 0.5 10.3 5.2 15.5 6 11.7 9.7 12.6 15 8 12.5 3.4 15 4.3 9.7 .5 6 5.7 5.2';

/** Excel's arrows: a pale fill in a darker outline, by the colour of the arrow. */
const ARROW_TONES: Record<string, [fill: string, stroke: string]> = {
  [RED]: ['#ff9198', '#d42313'],
  [YELLOW]: ['#f8db8f', '#df6c00'],
  [GREEN]: ['#a2ddaa', '#309048'],
  [GRAY]: ['#d9d9d9', '#808080'],
};

function arrow(rotation: number, color: string) {
  const [fill, stroke] = ARROW_TONES[color] ?? [color, color];
  return (
    <polygon
      points="1 6.5 9.5 6.5 6.5 3.5 8.5 1.5 15 8 8.5 14.5 6.5 12.5 9.5 9.5 1 9.5"
      fill={fill}
      stroke={stroke}
      strokeLinejoin="round"
      transform={`rotate(${rotation} 8 8)`}
    />
  );
}

function symbol(index: number, color: string) {
  const paths = ['m5 5 6 6m0-6-6 6', 'M8 4.5v4m0 2v1', 'm4.5 8 2.3 2.4 4.7-5'];
  return (
    <path
      d={paths[index]}
      stroke={color}
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      fill="none"
    />
  );
}

function light(color: string, rim = false) {
  return <circle cx="8" cy="8" r="5.5" fill={color} stroke={rim ? '#565656' : color} />;
}

function iconShape({ set, index }: RuleIcon): ReactNode {
  const color = [RED, YELLOW, GREEN][index] ?? GREEN;
  switch (set) {
    case 'threeArrows':
    case 'threeArrowsGray':
      return arrow([90, 0, -90][index] ?? 0, set === 'threeArrowsGray' ? GRAY : color);
    case 'fourArrows':
    case 'fourArrowsGray':
      return arrow(
        [90, 45, -45, -90][index] ?? 0,
        set === 'fourArrowsGray' ? GRAY : ([RED, YELLOW, YELLOW, GREEN][index] ?? GREEN),
      );
    case 'fiveArrows':
    case 'fiveArrowsGray':
      return arrow(
        [90, 45, 0, -45, -90][index] ?? 0,
        set === 'fiveArrowsGray' ? GRAY : ([RED, YELLOW, YELLOW, YELLOW, GREEN][index] ?? GREEN),
      );
    case 'threeTriangles':
      return <path fill={color} d={['M2 4h12l-6 9z', 'M2 6h12v4H2z', 'M2 12h12L8 3z'][index]} />;
    case 'threeTrafficLights':
    case 'threeTrafficLightsRimmed':
      return light(color, set === 'threeTrafficLightsRimmed');
    case 'fourTrafficLights':
      return light([DARK, RED, YELLOW, GREEN][index] ?? GREEN, true);
    case 'fourRedToBlack':
      return light([DARK, '#777', '#dba3a0', RED][index] ?? RED);
    case 'threeSigns':
      return index === 2 ? (
        light(color)
      ) : (
        <path
          fill={color}
          d={index === 0 ? 'M5 1.5h6l3.5 3.5v6L11 14.5H5L1.5 11V5z' : 'M8 1l7 7-7 7-7-7z'}
        />
      );
    case 'threeFlags':
      return <path fill={color} d="M2.5 2H6c3 0 4 2 8 0v8c-4 2-5 0-8 0H4v5H2.5z" />;
    case 'threeSymbols':
      return <g transform="translate(-3 -3) scale(1.375)">{symbol(index, color)}</g>;
    case 'threeSymbolsCircled':
      return (
        <>
          {light(color)}
          {symbol(index, '#fff')}
        </>
      );
    case 'threeStars':
      return (
        <>
          <polygon points={STAR} fill="#fff2bf" />
          <polygon
            points={STAR}
            fill={YELLOW}
            style={{ clipPath: `inset(0 ${(2 - index) * 50}% 0 0)` }}
          />
          <polygon points={STAR} fill="none" stroke="#b38625" strokeWidth=".8" />
        </>
      );
    case 'fourRatings':
    case 'fiveRatings':
      return Array.from({ length: 4 }, (_, bar) => {
        const height = 4 + bar * 3;
        return (
          <rect
            key={bar}
            x={1 + bar * 3.5}
            y={15 - height}
            width="2.75"
            height={height}
            fill={bar < (set === 'fourRatings' ? index + 1 : index) ? '#383838' : '#d9d9d9'}
          />
        );
      });
    case 'fiveQuarters':
      return (
        <>
          <circle cx="8" cy="8" r="6.2" fill={index === 4 ? DARK : '#fff'} stroke={DARK} />
          {index > 0 && index < 4 ? (
            <path
              fill={DARK}
              d={
                [
                  '',
                  'M8 8V1.8A6.2 6.2 0 0 1 14.2 8Z',
                  'M8 1.8a6.2 6.2 0 0 1 0 12.4Z',
                  'M8 8V1.8A6.2 6.2 0 1 1 1.8 8Z',
                ][index]
              }
            />
          ) : null}
        </>
      );
    case 'fiveBoxes':
      return (
        <>
          <rect x="1.5" y="1.5" width="13" height="13" fill="#fff" stroke={DARK} />
          {[
            [2, 2],
            [8, 2],
            [8, 8],
            [2, 8],
          ]
            .slice(0, index)
            .map(([x, y]) => (
              <rect key={`${x}:${y}`} x={x} y={y} width="6" height="6" fill={DARK} />
            ))}
        </>
      );
  }
}

export function ConditionalIcon({ icon, className }: { icon: RuleIcon; className?: string }) {
  return (
    <svg
      className={className}
      data-icon-set={icon.set}
      data-index={icon.index}
      viewBox="0 0 16 16"
      width="14"
      height="14"
      aria-hidden="true"
      focusable="false"
    >
      {iconShape(icon)}
    </svg>
  );
}
