// The Design pane with only frames selected (CANVAS-STAGE-010): their name, X, Y, W, H and
// rotation. A field whose values differ reads "Mixed"; a typed value or a scrub commits one batch
// to every selected unlocked frame (CANVAS-EDIT-011's rules). With elements picked the pane is
// CANVAS-EDIT's `right.design` slot.
import type { FrameEntry, Op } from '@usual-office/core/canvas';
import { useEffect, useRef, useState } from 'react';

import { useCanvasMirror } from '../mirror.ts';
import { useCanvasSession, useCanvasView, type CanvasSession } from '../session.ts';
import { selectedFrames } from '../stage/frames.ts';
import { normalAngle } from '../stage/geometry.ts';
import { colorParts, pickedColor, withAlpha } from '../design/cssValues.ts';
import { editOf } from '../edit/controller.ts';
import type { Rect, StyleTarget } from '../runtime/protocol.ts';
import { ColorField, Field, FieldGrid, IconButton, NumberField, Section } from '../ui/index.ts';
import { fillStyles, paintRoot, tokenedShorthand, type RootPaint } from './frameFill.ts';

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
    <>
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
      {/* spec: the frame fill is one frame's; with several selected there is no Fill section. */}
      {one ? <FrameFill key={one.id} session={session} frame={one} /> : null}
    </>
  );
}

/** The frame's `html` and `body` elements. */
function rootsOf(session: CanvasSession, frame: string): [string, string] | undefined {
  const tree = session.mirror.frameTree(frame);
  const root = (tag: string) => tree.find((e) => e.tag === tag && e.namespace === 'html')?.id;
  const html = root('html'),
    body = root('body');
  return html && body ? [html, body] : undefined;
}

type Roots = {
  html: RootPaint & { id: string };
  body: RootPaint & { id: string; rect: Rect | null };
};

/**
 * The frame's `html` and `body` as painted, read from the frame (its runtime's `uo:computed` and
 * `uo:locate`) when the frame changes; `undefined` until the first reading.
 */
function useRoots(session: CanvasSession, frame: string): Roots | undefined {
  const edit = editOf(session);
  const ids = rootsOf(session, frame);
  const key = ids?.join(',') ?? '';
  const [read, setRead] = useState<{ key: string; roots: Roots }>();
  useEffect(() => {
    const [html, body] = key.split(',');
    if (!html || !body) return;
    let live = true;
    const request = async () => {
      const bus = edit.bus(frame);
      const values = await bus.request('uo:computed', {
        elements: [html, body],
        properties: ['background-color', 'background-image'],
        fromTextRun: false,
      });
      const located = await bus.request('uo:locate', { elements: [body] });
      if (!live || !values) return;
      const paint = (id: string): RootPaint => {
        const v = values.find((r) => r.id === id)?.values ?? {};
        return {
          backgroundColor: v['background-color'] ?? '',
          backgroundImage: v['background-image'] ?? '',
        };
      };
      setRead({
        key,
        roots: {
          html: { id: html, ...paint(html) },
          body: { id: body, ...paint(body), rect: located?.[0]?.rect ?? null },
        },
      });
    };
    void request();
    const off = edit.onLayout(() => void request());
    return () => {
      live = false;
      off();
    };
  }, [edit, frame, key]);
  return read?.key === key ? read.roots : undefined;
}

/**
 * The frame's own fill (CANVAS-EDIT-017): the colour of the root that paints it, as the elements'
 * Fill shows theirs. More Colors… previews live and stores one batch on OK.
 */
export function FrameFill({ session, frame }: { session: CanvasSession; frame: FrameEntry }) {
  const edit = editOf(session);
  const roots = useRoots(session, frame.id);
  const gesture = useRef<ReturnType<typeof edit.styleGesture> | null>(null);
  if (!roots) return null;
  const root = paintRoot(roots.html, roots.body, frame) === 'html' ? roots.html : roots.body;
  const paint = colorParts(root.backgroundColor);
  const filled = paint.color !== undefined;
  const disabled = session.viewing || frame.locked;

  const target = (styles: StyleTarget['styles']): StyleTarget[] => [
    { element: root.id, ...(styles && { styles }) },
  ];
  async function write(color: string | null) {
    if (disabled) return;
    const previewing = gesture.current;
    gesture.current = null;
    const [start] = /^<[^>]*>/.exec(
      session.canvas.elementHtml(frame.id, root.id, { form: 'source' }),
    ) ?? [''];
    const styles = fillStyles(color, { ...root, tokened: tokenedShorthand(start) });
    if (previewing) {
      previewing.preview(target(styles));
      await previewing.end(true);
      return;
    }
    const ops = await edit.styleOps(frame.id, target(styles));
    if (ops.length > 0) session.apply(ops);
  }
  function preview(color: string | undefined) {
    if (disabled) return;
    if (color === undefined) {
      const previewing = gesture.current;
      gesture.current = null;
      void previewing?.end(false);
      return;
    }
    gesture.current ??= edit.styleGesture(frame.id);
    gesture.current.preview(
      target({ 'background-color': pickedColor(color, root.backgroundColor) }),
    );
  }

  return (
    <Section
      title="Fill"
      actions={
        filled ? (
          <IconButton
            icon="design:minus"
            label="Remove fill"
            disabled={disabled}
            onClick={() => void write(null)}
          />
        ) : (
          <IconButton
            icon="design:plus"
            label="Add fill"
            disabled={disabled}
            onClick={() => void write('#ffffff')}
          />
        )
      }
    >
      {filled ? (
        <ColorField
          title="Fill"
          none="No Fill"
          color={paint.color}
          opacity={paint.opacity}
          disabled={disabled}
          onPick={(c) => void write(c === null ? null : pickedColor(c, root.backgroundColor))}
          onPreview={preview}
          onOpacity={(p) => void write(withAlpha(root.backgroundColor, p / 100))}
        />
      ) : undefined}
    </Section>
  );
}

/**
 * An HTML tab's page with nothing picked (HTML-VIEW-003): its export size, the frame's stored
 * width and height (HTML-MODEL-001), and its fill.
 */
export function PageFrameDesign({ session }: { session: CanvasSession }) {
  const viewing = useCanvasView(session, (v) => v.mode === 'viewing');
  const shown = useCanvasMirror(session, (m) => m.frames[0]);
  const stored = useCanvasMirror(session, (m) => m.rawFrames[0]);
  if (!shown || !stored) return null;
  const fixed = viewing || stored.locked;
  const size = (
    key: 'width' | 'height',
    label: string,
    title: string,
    min: number,
    max: number,
  ) => (
    <NumberField
      key={key}
      label={label}
      title={title}
      value={Math.round(stored[key] * 100) / 100}
      min={min}
      max={max}
      disabled={fixed}
      onCommit={(value) => {
        const next = Math.round(Math.min(max, Math.max(min, value)));
        if (next !== stored[key])
          session.apply({ type: 'updateFrame', frame: stored.id, [key]: next });
      }}
    />
  );
  return (
    <>
      <Section title="Export size">
        <FieldGrid>
          {size('width', 'W', 'Export width', 320, 30_000)}
          {size('height', 'H', 'Export height', 200, 100_000)}
        </FieldGrid>
      </Section>
      <FrameFill key={shown.id} session={session} frame={shown} />
    </>
  );
}
