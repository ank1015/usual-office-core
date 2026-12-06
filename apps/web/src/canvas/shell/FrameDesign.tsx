// The Design pane with only frames selected (CANVAS-STAGE-010): their name, X, Y, W, H and
// rotation. A field whose values differ reads "Mixed"; Enter, Tab or leaving it commits one batch
// to every selected unlocked frame, and Escape puts the field back (CANVAS-EDIT-011's rules).
// With elements picked the pane is CANVAS-EDIT's `right.design` slot.
import type { FrameEntry, Op } from '@usual-office/core/canvas';
import { useState } from 'react';

import { useCanvasSession, type CanvasSession } from '../session.ts';
import { selectedFrames } from '../stage/frames.ts';
import { normalAngle } from '../stage/geometry.ts';

type Key = 'x' | 'y' | 'width' | 'height' | 'rotation';

const FIELDS: readonly { key: Key; label: string; title: string }[] = [
  { key: 'x', label: 'X', title: 'X' },
  { key: 'y', label: 'Y', title: 'Y' },
  { key: 'width', label: 'W', title: 'Width' },
  { key: 'height', label: 'H', title: 'Height' },
  { key: 'rotation', label: '°', title: 'Rotation' },
];

/** Numbers as the pane shows them: at most 2 decimals. */
function shown(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/** The field's text: the shared value, or "Mixed". */
export function sharedValue(frames: readonly FrameEntry[], key: Key | 'name'): string {
  const values = new Set(frames.map((f) => (key === 'name' ? f.name : shown(f[key]))));
  if (values.size === 1) return [...values][0] ?? '';
  return values.size === 0 ? '' : 'Mixed';
}

/**
 * The operations a typed value makes, or `undefined` when it is not a number. Sizes are at least
 * 1; the rotation is brought into (−180, 180]. Locked frames are left.
 */
export function frameFieldOps(
  frames: readonly FrameEntry[],
  key: Key,
  text: string,
): Op[] | undefined {
  const value = Number(text.trim().replace(/°$/, '').replace('−', '-'));
  if (text.trim() === '' || !Number.isFinite(value)) return undefined;
  const ops: Op[] = [];
  for (const f of frames) {
    if (f.locked) continue;
    let next = Math.round(value * 100) / 100;
    if (key === 'width' || key === 'height') next = Math.max(1, next);
    if (key === 'rotation') next = normalAngle(next);
    if (f[key] === next) continue;
    ops.push({ type: 'updateFrame', frame: f.id, [key]: next });
  }
  return ops;
}

function Field({
  label,
  title,
  value,
  disabled,
  commit,
}: {
  label: string;
  title: string;
  value: string;
  disabled: boolean;
  commit: (text: string) => void;
}) {
  const [draft, setDraft] = useState<string>();
  const done = () => {
    if (draft !== undefined && draft !== value) commit(draft);
    setDraft(undefined);
  };
  return (
    <label className="cv-design-field" title={title}>
      <span aria-hidden="true">{label}</span>
      <input
        aria-label={title}
        value={draft ?? value}
        disabled={disabled}
        spellCheck={false}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setDraft(e.currentTarget.value)}
        onBlur={done}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            done();
          }
          if (e.key === 'Escape') {
            e.preventDefault();
            setDraft(undefined);
          }
        }}
      />
    </label>
  );
}

export function FrameDesign({ session }: { session: CanvasSession }) {
  useCanvasSession(session);
  const frames = selectedFrames(session);
  if (frames.length === 0) return null;
  const fixed = session.viewing || frames.every((f) => f.locked);
  // spec: several frames share one name field only in reading it; a name is typed for one frame.
  const one = frames.length === 1 ? frames[0] : undefined;
  return (
    <div className="cv-design-frames">
      <div className="cv-pane-heading">
        <span>{one ? 'Frame' : `${frames.length} Frames`}</span>
      </div>
      <div className="cv-design-grid">
        <div className="cv-design-name">
          <Field
            key={one?.id ?? 'several'}
            label="Name"
            title="Name"
            value={sharedValue(frames, 'name')}
            disabled={fixed || !one || one.locked}
            commit={(text) => {
              const name = text.trim();
              if (one && name && name !== one.name)
                session.apply({ type: 'updateFrame', frame: one.id, name });
            }}
          />
        </div>
        {FIELDS.map((field) => (
          <Field
            key={field.key}
            label={field.label}
            title={field.title}
            value={sharedValue(frames, field.key)}
            disabled={fixed}
            commit={(text) => {
              const ops = frameFieldOps(selectedFrames(session), field.key, text);
              if (ops && ops.length > 0) session.apply(ops);
            }}
          />
        ))}
      </div>
    </div>
  );
}
