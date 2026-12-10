// Export Pictures (SLIDES-TAB-005): the shown slide or every slide, at a width in px.
import { useState } from 'react';

import { RibbonDialog, RibbonField } from '../../editor/ribbon/controls.tsx';
import './export.css';

export const MIN_WIDTH = 320;
export const MAX_WIDTH = 8192;

export type PictureChoice = { slides: 'current' | 'all'; width: number };

export function ExportPictures({
  format,
  close,
  save,
}: {
  format: 'png' | 'jpg';
  close: () => void;
  save: (choice: PictureChoice) => void;
}) {
  const [slides, setSlides] = useState<PictureChoice['slides']>('current');
  const [width, setWidth] = useState('1920');
  const value = Number(width);
  const valid = Number.isInteger(value) && value >= MIN_WIDTH && value <= MAX_WIDTH;
  return (
    <RibbonDialog
      title={format === 'png' ? 'Export PNG Pictures' : 'Export JPEG Pictures'}
      close={close}
      action="Export"
      disabled={!valid}
      submit={() => {
        save({ slides, width: value });
        close();
      }}
    >
      <fieldset className="sl-export-choice">
        <legend>Slides</legend>
        <label>
          <input
            type="radio"
            name="slides"
            checked={slides === 'current'}
            onChange={() => setSlides('current')}
          />
          Current Slide
        </label>
        <label>
          <input
            type="radio"
            name="slides"
            checked={slides === 'all'}
            onChange={() => setSlides('all')}
          />
          All Slides
        </label>
      </fieldset>
      <RibbonField label="Width (px)">
        <input
          type="number"
          min={MIN_WIDTH}
          max={MAX_WIDTH}
          step={1}
          value={width}
          aria-invalid={!valid || undefined}
          onChange={(e) => setWidth(e.target.value)}
        />
      </RibbonField>
    </RibbonDialog>
  );
}
