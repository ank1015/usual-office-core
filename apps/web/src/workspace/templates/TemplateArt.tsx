import type { JSX } from 'react';

function Drawing({ id }: { id: string }) {
  switch (id) {
    case 'invoice':
      return (
        <>
          <rect x="39" y="23" width="13" height="13" rx="2" opacity=".18" />
          <path d="M93 25h25m-25 5h18M39 43h23m-23 4h16" className="ink" />
          <path d="M39 55h80" stroke="currentColor" strokeWidth="6" opacity=".18" />
          <path d="M39 64h80m-80 6h80" className="rule" />
          <path d="M98 76h20" className="ink" />
        </>
      );
    case 'project-tracker':
      return (
        <>
          <Heading />
          {[39, 66, 93].map((x, i) => (
            <g key={x}>
              <rect x={x} y="35" width="24" height="40" rx="2" opacity=".07" />
              <rect x={x + 3} y="38" width="18" height="3" rx="1" opacity=".23" />
              <rect
                x={x + 3}
                y="46"
                width="18"
                height="9"
                rx="2"
                fill={['#c8571b', '#2b62c8', '#207346'][i]}
                opacity=".2"
              />
              {i !== 1 && <rect x={x + 3} y="60" width="18" height="8" rx="2" opacity=".16" />}
            </g>
          ))}
        </>
      );
    case 'meeting-notes':
      return (
        <>
          <Heading />
          <path d="M40 35h70m-70 5h53" className="rule" />
          {[49, 59, 69].map((y, i) => (
            <g key={y}>
              <rect x="40" y={y} width="5" height="5" rx="1" opacity=".22" />
              <path d={`M51 ${y + 2.5}h${[61, 48, 56][i]}`} className="ink" />
            </g>
          ))}
        </>
      );
    case 'sales-dashboard':
      return (
        <>
          <Heading />
          {[39, 67, 95].map((x) => (
            <rect key={x} x={x} y="35" width="23" height="9" rx="2" opacity=".17" />
          ))}
          {[10, 18, 15, 22, 28].map((height, i) => (
            <rect
              key={i}
              x={40 + 10 * i}
              y={73 - height}
              width="7"
              height={height}
              rx="1"
              fill="#207346"
              opacity={i % 2 ? '.18' : '.35'}
            />
          ))}
          <path d="m92 67 9-10 7 3 10-14" className="ink" />
        </>
      );
    case 'team-okrs':
      return (
        <>
          <Heading />
          {[40, 54, 68].map((y, i) => (
            <g key={y}>
              <path d={`M39 ${y}h18`} className="ink" />
              <rect x="65" y={y - 3} width="52" height="6" rx="3" opacity=".1" />
              <rect x="65" y={y - 3} width={[39, 26, 32][i]} height="6" rx="3" opacity=".35" />
            </g>
          ))}
        </>
      );
    case 'weekly-planner':
      return (
        <>
          <Heading />
          <rect x="39" y="34" width="79" height="7" fill="currentColor" opacity=".15" />
          <path
            d="M39 52h79m-79 11h79m-79 11h79M54 41v33m16-33v33m16-33v33m16-33v33"
            className="rule"
          />
          <path
            d="M40 46h12m19 11h13m4 11h12"
            stroke="currentColor"
            strokeWidth="4"
            opacity=".27"
          />
        </>
      );
    case 'habit-tracker':
      return (
        <>
          <Heading />
          {['1011010', '1111111', '0101101', '1101011'].map((days, r) => (
            <g key={days}>
              <path d={`M39 ${38 + r * 10}h${[16, 21, 15, 19][r]}`} className="ink" />
              {Array.from(days, (day, c) => (
                <rect
                  key={c}
                  x={65 + c * 8}
                  y={35 + r * 10}
                  width="6"
                  height="6"
                  rx="1.5"
                  opacity={day === '1' ? '.29' : '.08'}
                />
              ))}
            </g>
          ))}
        </>
      );
    default:
      return (
        <>
          <Heading />
          <rect x="39" y="34" width="79" height="7" rx="1" opacity=".19" />
          <path d="M39 48h79m-79 8h79m-79 8h79m-79 8h79M78 41v31m20-31v31" className="rule" />
          <path d="M40 77h23" className="ink" />
        </>
      );
  }
}

function Heading() {
  return <rect x="39" y="23" width="37" height="4" rx="1.5" opacity=".4" />;
}

const colors: Record<string, string> = {
  invoice: '#207346',
  'meeting-notes': '#2b62c8',
  'weekly-planner': '#2b62c8',
  'project-tracker': '#c8571b',
  'sales-dashboard': '#c8571b',
};

export function TemplateArt({ id }: { id: string }): JSX.Element {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 156 96"
      width="100%"
      height="100%"
      fill="currentColor"
      color={colors[id] ?? '#207346'}
    >
      <style>
        {
          '.template-art .ink,.template-art .rule{fill:none;stroke:currentColor;stroke-linecap:round;stroke-linejoin:round}.template-art .ink{opacity:.4;stroke-width:2}.template-art .rule{opacity:.18;stroke-width:1.5}'
        }
      </style>
      <rect width="156" height="96" fill="#fff" />
      <rect width="156" height="96" opacity=".075" />
      <rect
        x="30"
        y="13"
        width="97"
        height="70"
        rx="2.5"
        fill="#fff"
        stroke="currentColor"
        strokeOpacity=".35"
        strokeWidth="1.4"
      />
      <g className="template-art">
        <Drawing id={id} />
      </g>
    </svg>
  );
}
