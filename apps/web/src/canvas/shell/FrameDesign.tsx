// The Design pane with only frames selected (CANVAS-STAGE-010): their name, X, Y, W, H and
// rotation. A field whose values differ reads "Mixed"; a typed value or a scrub commits one batch
// to every selected unlocked frame (CANVAS-EDIT-011's rules). With elements picked the pane is
// CANVAS-EDIT's `right.design` slot.
import type { FrameEntry, Op } from '@usual-office/core/canvas';

import { useCanvasSession, type CanvasSession } from '../session.ts';
import { selectedFrames } from '../stage/frames.ts';
import { normalAngle } from '../stage/geometry.ts';
import { Field, FieldGrid, NumberField, Section } from '../ui/index.ts';

type Key = 'x' | 'y' | 'width' | 'height' | 'rotation';

/** The frames' shared value, or `'mixed'`. */
export function sharedNumber(
  frames: readonly FrameEntry[],
  key: Key,
): number | 'mixed' | undefined {
  const values = new Set(frames.map((f) => Math.round(f[key] * 100) / 100));
  if (values.size > 1) return 'mixed';
  return [...values][0];
}

/**
 * The operations a value makes for the frames: sizes at least 1, the rotation brought into
 * (−180, 180], at most 2 decimals; locked frames and frames already there are left.
 */
export function frameFieldOps(frames: readonly FrameEntry[], key: Key, value: number): Op[] {
  let next = Math.round(value * 100) / 100;
  if (key === 'width' || key === 'height') next = Math.max(1, next);
  if (key === 'rotation') next = normalAngle(next);
  return frames.flatMap((f): Op[] =>
    f.locked || f[key] === next ? [] : [{ type: 'updateFrame', frame: f.id, [key]: next }],
  );
}

const FIELDS: readonly { key: Key; label: string; title: string; unit?: string; min?: number }[] = [
  { key: 'x', label: 'X', title: 'X' },
  { key: 'y', label: 'Y', title: 'Y' },
  { key: 'width', label: 'W', title: 'Width', min: 1 },
  { key: 'height', label: 'H', title: 'Height', min: 1 },
  { key: 'rotation', label: '↻', title: 'Rotation', unit: '°' },
];

export function FrameDesign({ session }: { session: CanvasSession }) {
  useCanvasSession(session);
  const frames = selectedFrames(session);
  if (frames.length === 0) return null;
  const fixed = session.viewing || frames.every((f) => f.locked);
  // spec: several frames share the name field only in reading it; a name is typed for one frame.
  const [one] = frames.length === 1 ? frames : [];
  const names = new Set(frames.map((f) => f.name));
  const field = (f: (typeof FIELDS)[number]) => (
    <NumberField
      key={f.key}
      label={f.label}
      title={f.title}
      unit={f.unit}
      value={sharedNumber(frames, f.key)}
      {...(f.min !== undefined && { min: f.min })}
      disabled={fixed}
      onCommit={(value) => {
        const ops = frameFieldOps(selectedFrames(session), f.key, value);
        if (ops.length > 0) session.apply(ops);
      }}
    />
  );
  return (
    <Section title={one ? 'Frame' : `${frames.length} Frames`}>
      <Field
        key={one?.id ?? 'several'}
        title="Name"
        value={names.size === 1 ? (frames[0]?.name ?? '') : ''}
        mixed={names.size > 1}
        disabled={fixed || !one || one.locked}
        onCommit={(text) => {
          const name = text.trim();
          if (one && name && name !== one.name)
            session.apply({ type: 'updateFrame', frame: one.id, name });
        }}
      />
      <FieldGrid>{FIELDS.slice(0, 4).map(field)}</FieldGrid>
      {/* spec: rotation has no partner here (frames have no corner radius), so it takes the row. */}
      {field(FIELDS[4] as (typeof FIELDS)[number])}
    </Section>
  );
}
