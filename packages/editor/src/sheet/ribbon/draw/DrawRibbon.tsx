import { Group, RibbonTab } from '../../../editor/ribbon/controls.tsx';
import { Dropdown, useDropdown } from '../../../editor/ribbon/menu.tsx';
import { leaveObjects } from '../insert/objectStore.ts';
import {
  highlightColors,
  names,
  penColors,
  pens,
  selectTool,
  setPen,
  toggleTouch,
  useInkTools,
  type Pen,
} from './tools.ts';
import './draw.css';
import { useSheetScope } from '../../scope.ts';

function ToolIcon({
  kind,
  color = '#161616',
}: {
  kind: Pen | 'select' | 'eraser' | 'touch';
  color?: string;
}) {
  return (
    <svg viewBox="0 0 24 28" width="22" height="26" aria-hidden="true">
      {kind === 'select' ? (
        <path
          d="M5 3v21l5.1-6.1 4.4 7 3-1.8-4.5-7.2 7.5-.8z"
          fill="white"
          stroke="currentColor"
          strokeLinejoin="round"
        />
      ) : kind === 'eraser' ? (
        <>
          <path d="M6 3h12v6H6z" fill="#f3d37b" />
          <path d="M6 9h12v10H6z" fill="#171717" />
          <path d="M7 19h10v5q0 2-2 2H9q-2 0-2-2z" fill="#cd8ac8" stroke="#555" />
        </>
      ) : kind === 'touch' ? (
        <>
          <path
            d="M9 17V8a1.5 1.5 0 0 1 3 0v6-2a1.5 1.5 0 0 1 3 0v1a1.5 1.5 0 0 1 3 0v1a1.5 1.5 0 0 1 3 0v4c0 5-2 8-6 8-3 0-4-1-6-3l-5-6q-1-3 2-2z"
            fill="none"
            stroke="currentColor"
          />
          <path d="M13 4q2-3 4 1t5 0" fill="none" stroke="#dc342d" />
        </>
      ) : kind === 'highlighter' ? (
        <>
          <path d="M2 2h20v12H2z" fill={color} stroke="#555" />
          <path d="M2 15h20l-7 6H9z" fill="#171717" />
          <path d="M9 21h6v4l-6 2z" fill={color} stroke="#555" strokeWidth=".6" />
        </>
      ) : (
        <>
          <path d="M6 2h12v5H6z" fill={color} />
          <path d="M6 9h12l-3.3 10H9.3z" fill="#171717" />
          <path d="M9.7 20h4.6l-1.8 6h-1z" fill={color} stroke="#555" strokeWidth=".5" />
        </>
      )}
    </svg>
  );
}

function PenButton({ pen }: { pen: Pen }) {
  const scope = useSheetScope();
  const { tool, pens: settings, recent } = useInkTools();
  const menu = useDropdown();
  const selected = tool === pen;
  const { color, width } = settings[pen];
  function swatches(label: string, colors: string[]) {
    return (
      <div role="group" aria-label={label} className="ink-colors">
        {colors.map((c) => (
          <button
            key={c}
            data-focusable=""
            type="button"
            aria-label={c}
            aria-pressed={c === color}
            style={{ backgroundColor: c }}
            onClick={() => {
              setPen(scope, pen, { color: c });
              menu.close();
            }}
          />
        ))}
      </div>
    );
  }
  return (
    <>
      <button
        type="button"
        className="ink-tool"
        aria-label={names[pen]}
        title={names[pen]}
        aria-pressed={selected}
        aria-haspopup="dialog"
        aria-expanded={menu.open}
        onClick={(e) => {
          if (selected) menu.toggle(e.currentTarget);
          else {
            leaveObjects(scope);
            selectTool(scope, pen);
          }
        }}
      >
        <ToolIcon kind={pen} color={color} />
        {selected && <span className="ink-caret">▾</span>}
      </button>
      <Dropdown
        state={menu}
        role="dialog"
        label={names[pen] + ' options'}
        className="x-menu ink-options"
      >
        {() => (
          <>
            <label>
              Thickness
              <input
                type="range"
                data-focusable=""
                onKeyDown={(e) => {
                  if (
                    [
                      'ArrowLeft',
                      'ArrowRight',
                      'ArrowDown',
                      'ArrowUp',
                      'Home',
                      'End',
                      'PageUp',
                      'PageDown',
                    ].includes(e.key)
                  )
                    e.stopPropagation();
                }}
                min={pen === 'highlighter' ? 4 : 1}
                max={pen === 'highlighter' ? 24 : 10}
                step="1"
                value={width}
                onChange={(e) => setPen(scope, pen, { width: e.currentTarget.valueAsNumber })}
              />
            </label>
            <div>Recent Colors</div>
            {swatches('Recent Colors', recent)}
            <div>Standard Colors</div>
            {swatches('Standard Colors', pen === 'highlighter' ? highlightColors : penColors)}
          </>
        )}
      </Dropdown>
    </>
  );
}

export function DrawRibbon() {
  const scope = useSheetScope();
  const state = useInkTools();
  return (
    <RibbonTab label="Draw tools">
      <Group name="Drawing Tools">
        {(['select', 'eraser'] as const).map((kind) => {
          const name = kind === 'select' ? 'Select' : 'Eraser';
          return (
            <button
              type="button"
              key={kind}
              className="ink-tool"
              aria-label={name}
              title={name}
              aria-pressed={state.tool === kind}
              onClick={() => {
                if (kind === 'eraser') leaveObjects(scope);
                selectTool(scope, kind);
              }}
            >
              <ToolIcon kind={kind} />
            </button>
          );
        })}
        {pens.map((pen) => (
          <PenButton key={pen} pen={pen} />
        ))}
      </Group>
      <Group name="Touch">
        <button
          type="button"
          className="ink-tool"
          aria-label="Draw with Touch"
          title="Draw with Touch"
          aria-pressed={state.touch}
          onClick={() => toggleTouch(scope)}
        >
          <ToolIcon kind="touch" />
        </button>
      </Group>
    </RibbonTab>
  );
}
