import type { Drawing } from '@usual-office/core/sheets';
import { useState } from 'react';

import { useEditor } from '../../editor.tsx';
import { RibbonField } from '../../../editor/ribbon/controls.tsx';
import { Picture } from './Picture.tsx';
import { RibbonDialog } from '../RibbonDialog.tsx';

export function DrawingAltText({ drawing, close }: { drawing: Drawing; close: () => void }) {
  const editor = useEditor();
  const [title, setTitle] = useState(drawing.details?.altTitle ?? '');
  const [description, setDescription] = useState(
    drawing.details?.altDescription ??
      (drawing.content.type === 'picture' ? (drawing.content.altText ?? '') : ''),
  );
  const submit = () => {
    const content =
      drawing.content.type === 'picture'
        ? { ...drawing.content, altText: description }
        : drawing.content;
    if (
      editor.apply({
        type: 'setDrawing',
        sheet: editor.sheet,
        drawing: {
          ...drawing,
          content,
          details: { ...drawing.details, altTitle: title, altDescription: description },
        },
      })
    )
      close();
  };
  return (
    <RibbonDialog title="Alternative Text" action="OK" close={close} submit={submit}>
      <RibbonField label="Title">
        <input value={title} onChange={(e) => setTitle(e.target.value)} />
      </RibbonField>
      <RibbonField label="Description">
        <textarea value={description} onChange={(e) => setDescription(e.target.value)} />
      </RibbonField>
    </RibbonDialog>
  );
}

export function DrawingRotation({
  rotation,
  save,
  close,
}: {
  rotation: number;
  save: (rotation: number) => void;
  close: () => void;
}) {
  const [angle, setAngle] = useState(String(rotation));
  const valid = angle.trim() !== '' && Number.isFinite(Number(angle));
  return (
    <RibbonDialog
      title="Rotate"
      action="OK"
      close={close}
      disabled={!valid}
      submit={() => {
        save(Number(angle));
        close();
      }}
    >
      <RibbonField label="Rotation (degrees)">
        <input type="number" value={angle} onChange={(e) => setAngle(e.target.value)} />
      </RibbonField>
    </RibbonDialog>
  );
}

type Crop = [number, number, number, number];

export function DrawingCrop({
  drawing,
  save,
  close,
}: {
  drawing: Drawing;
  save: (crop: Crop) => void;
  close: () => void;
}) {
  const [edges, setEdges] = useState((drawing.details?.crop ?? [0, 0, 0, 0]).map(String));
  const [top = 0, right = 0, bottom = 0, left = 0] = edges.map(Number);
  const crop: Crop = [top, right, bottom, left];
  const valid =
    edges.every((edge) => edge !== '' && Number(edge) >= 0) &&
    left + right < 100 &&
    top + bottom < 100;
  if (drawing.content.type !== 'picture') return null;
  return (
    <RibbonDialog
      title="Crop"
      action="OK"
      close={close}
      disabled={!valid}
      submit={() => {
        save(crop);
        close();
      }}
    >
      <div className="insert-crop-preview">
        <Picture content={drawing.content} crop={valid ? crop : undefined} />
      </div>
      {['Top', 'Right', 'Bottom', 'Left'].map((edge, index) => (
        <RibbonField key={edge} label={`${edge} (%)`}>
          <input
            type="number"
            min={0}
            max={99}
            value={edges[index]}
            onChange={(e) => {
              const value = e.target.value;
              setEdges((before) => before.map((item, at) => (index === at ? value : item)));
            }}
          />
        </RibbonField>
      ))}
    </RibbonDialog>
  );
}
