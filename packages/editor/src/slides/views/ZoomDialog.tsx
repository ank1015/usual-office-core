// View › Zoom (SLIDES-RIBBON-008): PowerPoint for the web's Zoom to dialog, Fit or a percent for
// the slide.
import { useState } from 'react';

import { RibbonDialog } from '../../editor/ribbon/controls.tsx';
import { openDialog } from '../../editor/ribbon/hosts.tsx';
import type { SlidesView } from '../view.ts';
import { zoomOf } from './mode.ts';
import './views.css';

const PRESETS = [400, 200, 150, 100, 66, 50, 33] as const;

export function openZoom(view: SlidesView): void {
  openDialog((close) => <ZoomDialog zoom={zoomOf(view)} close={close} />, view.editor);
}

export function ZoomDialog({
  zoom,
  close,
}: {
  zoom: ReturnType<typeof zoomOf>;
  close: () => void;
}) {
  const [choice, setChoice] = useState<'fit' | number | undefined>(
    zoom.fit ? 'fit' : PRESETS.find((p) => p === zoom.percent),
  );
  return (
    <RibbonDialog
      title="Zoom to"
      close={close}
      disabled={choice === undefined}
      submit={() => {
        if (choice === 'fit') zoom.toFit();
        else if (choice !== undefined) zoom.set(choice);
        close();
      }}
    >
      <fieldset className="sl-zoom-choice" aria-label="Zoom to">
        <label>
          <input
            type="radio"
            name="zoom"
            checked={choice === 'fit'}
            onChange={() => setChoice('fit')}
          />
          Fit
        </label>
        {PRESETS.map((p) => (
          <label key={p}>
            <input type="radio" name="zoom" checked={choice === p} onChange={() => setChoice(p)} />
            {p}%
          </label>
        ))}
      </fieldset>
    </RibbonDialog>
  );
}
