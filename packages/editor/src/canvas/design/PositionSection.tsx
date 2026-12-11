// Position (CANVAS-EDIT-012): align in the parent (or arrange several), X and Y from the parent's
// box, rotation, flips, the position type and the order among siblings.
import { Dropdown, MenuEntries, useDropdown } from '../../editor/ribbon/menu.tsx';
import type { ElementInfo, Rect } from '../runtime/protocol.ts';
import { FieldGrid, IconButton, NumberField, Section, Select } from '../ui/index.ts';
import { parentOrigin, type Reading } from './useInspect.ts';
import { shared, type Writer } from './writer.ts';

type Edge = 'start' | 'center' | 'end';
const ALIGN: readonly { axis: 'x' | 'y'; edge: Edge; icon: string; label: string; key: string }[] =
  [
    { axis: 'x', edge: 'start', icon: 'design:align-left', label: 'Align left', key: '⌥A' },
    {
      axis: 'x',
      edge: 'center',
      icon: 'design:align-hcenter',
      label: 'Align horizontal centers',
      key: '⌥H',
    },
    { axis: 'x', edge: 'end', icon: 'design:align-right', label: 'Align right', key: '⌥D' },
    { axis: 'y', edge: 'start', icon: 'design:align-top', label: 'Align top', key: '⌥W' },
    {
      axis: 'y',
      edge: 'center',
      icon: 'design:align-vcenter',
      label: 'Align vertical centers',
      key: '⌥V',
    },
    { axis: 'y', edge: 'end', icon: 'design:align-bottom', label: 'Align bottom', key: '⌥S' },
  ];

const POSITIONS = ['static', 'relative', 'absolute', 'fixed', 'sticky'] as const;

/** An angle in (−180, 180]. */
export function wrapAngle(deg: number): number {
  let a = ((((deg + 180) % 360) + 360) % 360) - 180;
  if (a === -180) a = 180;
  return Math.round(a * 100) / 100;
}

const FACTOR: Record<Edge, number> = { start: 0, center: 0.5, end: 1 };

/** Where each box goes when several are arranged along an axis: their bounds' edge or centre. */
export function arrangeTargets(
  rects: readonly { id: string; rect: Rect }[],
  axis: 'x' | 'y',
  edge: Edge,
): { id: string; x: number; y: number }[] {
  const size = axis === 'x' ? 'width' : 'height';
  const start = Math.min(...rects.map((r) => r.rect[axis]));
  const end = Math.max(...rects.map((r) => r.rect[axis] + r.rect[size]));
  return rects.map(({ id, rect }) => {
    const at = start + (end - start - rect[size]) * FACTOR[edge];
    return axis === 'x' ? { id, x: at, y: rect.y } : { id, x: rect.x, y: at };
  });
}

async function arrange(writer: Writer, axis: 'x' | 'y', edge: Edge) {
  const rects = writer.infos
    .filter((i) => writer.ids.includes(i.id) && i.geometry.enabled)
    .map((i) => ({ id: i.id, rect: i.rect }));
  const ops = [];
  for (const t of arrangeTargets(rects, axis, edge)) {
    ops.push(
      ...(await writer.edit.geometryOps(writer.frame, { kind: 'move', x: t.x, y: t.y }, [t.id])),
    );
  }
  writer.edit.applyLive(writer.frame, ops);
}

function offset(info: ElementInfo, parents: Reading['parents'], axis: 'x' | 'y'): number {
  const origin = parentOrigin(info, parents);
  return Math.round((info.rect[axis] - (origin?.[axis] ?? 0)) * 100) / 100;
}

export function PositionSection({ writer, reading }: { writer: Writer; reading: Reading }) {
  const menu = useDropdown();
  const { infos, disabled } = writer;
  const geometry = !disabled && infos.every((i) => i.geometry.enabled);
  const several = writer.ids.length > 1;
  // Aligning several and turning by 90° work from the shown values: not while those are the
  // previous pick's (`stale`).
  const canAlign =
    !disabled && (several ? geometry && !writer.stale : infos.every((i) => i.geometry.canAlign));
  const rotation = shared(infos, (i) => i.rotation ?? 0);
  const primary = infos.at(-1);
  const turn = (by: number) =>
    writer.geometry({ kind: 'rotate', value: wrapAngle((primary?.rotation ?? 0) + by) });
  const xy = (axis: 'x' | 'y') => (
    <NumberField
      label={axis.toUpperCase()}
      title={axis.toUpperCase()}
      value={shared(infos, (i) => offset(i, reading.parents, axis))}
      disabled={!geometry}
      onCommit={(value) => writer.geometry({ kind: 'position', axis, value }, axis)}
      onScrub={(value, phase) => writer.scrubGeometry(phase, { kind: 'position', axis, value })}
    />
  );
  return (
    <Section title="Position">
      <div className="cv-de-buttons" role="group" aria-label="Align">
        {ALIGN.map((a) => (
          <IconButton
            key={a.label}
            icon={a.icon}
            label={a.label}
            shortcut={a.key}
            disabled={!canAlign}
            onClick={() => {
              if (several) void arrange(writer, a.axis, a.edge);
              else writer.geometry({ kind: 'align', axis: a.axis, edge: a.edge });
            }}
          />
        ))}
      </div>
      <FieldGrid>
        {xy('x')}
        {xy('y')}
      </FieldGrid>
      <div className="cv-de-row" data-split="">
        <NumberField
          label={<span aria-hidden="true">↻</span>}
          title="Rotation"
          unit="°"
          value={rotation}
          disabled={!geometry}
          onCommit={(value) =>
            writer.geometry({ kind: 'rotate', value: wrapAngle(value) }, 'rotate')
          }
          onScrub={(value, phase) =>
            writer.scrubGeometry(phase, { kind: 'rotate', value: wrapAngle(value) })
          }
        />
        <div className="cv-de-buttons">
          <IconButton
            icon="design:rotate"
            label="Rotate"
            aria-haspopup="menu"
            aria-expanded={menu.open}
            disabled={!geometry || writer.stale}
            onClick={(e) => menu.toggle(e.currentTarget)}
          />
          <Dropdown state={menu} label="Rotate">
            {() => (
              <MenuEntries
                entries={[
                  { label: 'Rotate 180°', run: () => turn(180) },
                  { label: 'Rotate 90° Left', run: () => turn(-90) },
                  { label: 'Rotate 90° Right', run: () => turn(90) },
                ]}
              />
            )}
          </Dropdown>
          <IconButton
            icon="design:flip-h"
            label="Flip horizontal"
            shortcut="⇧H"
            disabled={!geometry}
            onClick={() => writer.geometry({ kind: 'flip', axis: 'x' })}
          />
          <IconButton
            icon="design:flip-v"
            label="Flip vertical"
            shortcut="⇧V"
            disabled={!geometry}
            onClick={() => writer.geometry({ kind: 'flip', axis: 'y' })}
          />
        </div>
      </div>
      <FieldGrid>
        <Select
          label="Type"
          title="Position type"
          value={shared(infos, (i) => i.position)}
          options={POSITIONS.map((p) => ({ value: p, label: p[0]?.toUpperCase() + p.slice(1) }))}
          disabled={disabled}
          onChange={(position) => writer.set({ position })}
        />
        {primary && !several ? (
          <div className="cv-ui-field" role="group" aria-label="Order" data-disabled="">
            <span className="cv-ui-field-label">Order</span>
            {/* Counted as the Layers list is, front first (CANVAS-EDIT-041). */}
            <span className="cv-de-order">
              {primary.count - primary.index + 1} of {primary.count}
            </span>
          </div>
        ) : null}
      </FieldGrid>
    </Section>
  );
}
