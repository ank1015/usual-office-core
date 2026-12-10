// View › Zoom (SLIDES-RIBBON-008): PowerPoint's Zoom dialog, Fit or a percent for the slide.
import { useState } from 'react';

import { RibbonDialog, RibbonField } from '../../editor/ribbon/controls.tsx';
import { openDialog } from '../../editor/ribbon/hosts.tsx';
import { MAX_ZOOM, MIN_ZOOM, type SlidesView } from '../view.ts';
import { zoomOf } from './mode.ts';
import './views.css';

const PRESETS = [400, 200, 100, 66, 50, 33] as const;

export function openZoom(view: SlidesView): void {
  openDialog((close) => <ZoomDialog zoom={zoomOf(view)} close={close} />);
}

export function ZoomDialog({
  zoom,
  close,
}: {
  zoom: ReturnType<typeof zoomOf>;
  close: () => void;
}) {
  const [choice, setChoice] = useState<'fit' | number>(zoom.fit ? 'fit' : zoom.percent);
  const [typed, setTyped] = useState(String(zoom.percent));
  const value = Number(typed);
  const valid = Number.isInteger(value) && value >= MIN_ZOOM && value <= MAX_ZOOM;
  const pick = (next: 'fit' | number) => {
    setChoice(next);
    if (next !== 'fit') setTyped(String(next));
  };
  return (
    <RibbonDialog
      title="Zoom"
      close={close}
      disabled={choice !== 'fit' && !valid}
      submit={() => {
        if (choice === 'fit') zoom.toFit();
        else zoom.set(value);
        close();
      }}
    >
      <fieldset className="sl-zoom-choice">
        <legend>Zoom to</legend>
        <label>
          <input type="radio" name="zoom" checked={choice === 'fit'} onChange={() => pick('fit')} />
          Fit
        </label>
        {PRESETS.map((p) => (
          <label key={p}>
            <input type="radio" name="zoom" checked={choice === p} onChange={() => pick(p)} />
            {p}%
          </label>
        ))}
      </fieldset>
      <RibbonField label="Percent">
        <input
          type="number"
          min={MIN_ZOOM}
          max={MAX_ZOOM}
          step={1}
          value={typed}
          disabled={choice === 'fit'}
          aria-invalid={(choice !== 'fit' && !valid) || undefined}
          onChange={(e) => {
            setTyped(e.target.value);
            const n = Number(e.target.value);
            setChoice(Number.isInteger(n) ? n : 0);
          }}
        />
      </RibbonField>
    </RibbonDialog>
  );
}
