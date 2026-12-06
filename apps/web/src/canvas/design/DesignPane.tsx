// The Design pane with elements picked (CANVAS-EDIT-011 … -018): Position, Layout, Appearance,
// Typography, Fill, Stroke and Effects, in Figma's order, for the picked elements of the
// primary's frame. Locked elements are left out of every write; with some locked the pane says
// how many it edits (CANVAS-EDIT-010).
import { editOf } from '../edit/controller.ts';
import { isLocked } from '../edit/model.ts';
import type { SlotProps } from '../slots.tsx';
import { useCanvasSession } from '../session.ts';
import { LayoutSection } from './LayoutSection.tsx';
import { AppearanceSection, EffectsSection, FillSection, StrokeSection } from './PaintSections.tsx';
import { PositionSection } from './PositionSection.tsx';
import { TypographySection } from './TypographySection.tsx';
import { useInspect } from './useInspect.ts';
import { Writer } from './writer.ts';
import './design.css';

export function DesignPane({ session }: SlotProps) {
  const view = useCanvasSession(session);
  const picked = view.picked;
  const edit = editOf(session);
  const frame = picked?.frame ?? '';
  const ids = picked?.elements ?? [];
  const reading = useInspect(edit, frame, ids);
  if (!picked || !reading) return null;
  const editable = ids.filter((id) => !isLocked(session.canvas, frame, id));
  const shown = editable.length > 0 ? editable : ids;
  // While a new pick is read, the previous one's values stay (CANVAS-EDIT-011).
  const fresh = reading.infos.filter((i) => shown.includes(i.id));
  const infos = fresh.length > 0 ? fresh : reading.infos;
  if (infos.length === 0) return null;
  const writer = new Writer(edit, frame, editable, infos, session.viewing || editable.length === 0);
  const text = infos.some((i) => i.hasText);
  return (
    <div className="cv-de" key={`${frame}:${ids.join(',')}`}>
      {editable.length > 0 && editable.length < ids.length ? (
        <div className="cv-de-note" role="status">
          {editable.length} of {ids.length} layers editable
        </div>
      ) : null}
      <PositionSection writer={writer} reading={reading} />
      <LayoutSection writer={writer} />
      <AppearanceSection writer={writer} />
      {text ? <TypographySection writer={writer} /> : null}
      <FillSection writer={writer} />
      <StrokeSection writer={writer} />
      <EffectsSection writer={writer} />
    </div>
  );
}
