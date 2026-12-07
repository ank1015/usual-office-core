// The Design pane with elements picked (CANVAS-EDIT-011 … -018): Position, Layout, Appearance,
// Typography, Video (CANVAS-EDIT-033), Fill, Stroke and Effects, in Figma's order, for the
// picked elements of the primary's frame. Locked elements are left out of every write; with
// some locked the pane says how many it edits (CANVAS-EDIT-010).
import { useSyncExternalStore } from 'react';

import { ComponentSection } from '../assets/ComponentSection.tsx';
import { LinkSource } from '../links/LinkSource.tsx';
import { editOf, type EditState } from '../edit/controller.ts';
import { isLocked } from '../edit/model.ts';
import type { ElementInfo } from '../runtime/protocol.ts';
import type { SlotProps } from '../slots.tsx';
import { useCanvasSession } from '../session.ts';
import { LayoutSection } from './LayoutSection.tsx';
import { AppearanceSection, EffectsSection, FillSection, StrokeSection } from './PaintSections.tsx';
import { PositionSection } from './PositionSection.tsx';
import { TypographySection } from './TypographySection.tsx';
import { VideoSection } from './VideoSection.tsx';
import { useInspect } from './useInspect.ts';
import { Writer } from './writer.ts';
import './design.css';

/**
 * While text is edited, the edited element's text fields show the run at the caret or
 * selection, as the runtime reports it (CANVAS-EDIT-016, -029).
 */
export function withRun(
  info: ElementInfo,
  { text, editing }: Pick<EditState, 'text' | 'editing'>,
): ElementInfo {
  if (!text || editing?.element !== info.id || text.element !== info.id) return info;
  const s = text.style;
  const size = s.fontSize === undefined ? NaN : parseFloat(s.fontSize);
  return {
    ...info,
    color: s.color ?? info.color,
    fontFamily: s.fontFamily ?? info.fontFamily,
    fontSize: Number.isFinite(size) ? Math.round(size * 100) / 100 : info.fontSize,
    fontWeight: s.fontWeight ?? info.fontWeight,
    lineHeight: s.lineHeight ?? info.lineHeight,
    letterSpacing: s.letterSpacing ?? info.letterSpacing,
    textAlign: s.textAlign ?? info.textAlign,
    textDecorationLine: s.textDecorationLine ?? info.textDecorationLine,
    textTransform: s.textTransform ?? info.textTransform,
    textMixed: [],
  };
}

export function DesignPane({ session }: SlotProps) {
  const view = useCanvasSession(session);
  const picked = view.picked;
  const edit = editOf(session);
  const frame = picked?.frame ?? '';
  const ids = picked?.elements ?? [];
  const reading = useInspect(edit, frame, ids);
  // Only what the run overlay reads, so hovering does not redraw the pane.
  const text = useSyncExternalStore(edit.subscribe, () => edit.getState().text);
  const editing = useSyncExternalStore(edit.subscribe, () => edit.getState().editing);
  if (!picked || !reading) return null;
  const editable = ids.filter((id) => !isLocked(session.canvas, frame, id));
  const shown = editable.length > 0 ? editable : ids;
  // While a new pick is read, the previous one's values stay (CANVAS-EDIT-011).
  const fresh = reading.infos.filter((i) => shown.includes(i.id));
  const infos = (fresh.length > 0 ? fresh : reading.infos).map((i) =>
    withRun(i, { text, editing }),
  );
  if (infos.length === 0) return null;
  const writer = new Writer(edit, frame, editable, infos, session.viewing || editable.length === 0);
  const hasText = infos.some((i) => i.hasText);
  return (
    <div className="cv-de" key={`${frame}:${ids.join(',')}`}>
      {editable.length > 0 && editable.length < ids.length ? (
        <div className="cv-de-note" role="status">
          {editable.length} of {ids.length} layers editable
        </div>
      ) : null}
      <ComponentSection session={session} />
      <LinkSource session={session} />
      <PositionSection writer={writer} reading={reading} />
      <LayoutSection writer={writer} />
      <AppearanceSection writer={writer} />
      {hasText ? <TypographySection writer={writer} /> : null}
      <VideoSection writer={writer} />
      <FillSection writer={writer} />
      <StrokeSection writer={writer} />
      <EffectsSection writer={writer} />
    </div>
  );
}
