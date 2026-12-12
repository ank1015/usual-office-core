// spec: CANVAS-IO-013 (a font file whose face is not read asks for it: one dialog for the files
// of one pick, drop or paste, each prefilled from what was read and the file's name).
import { useEffect, useRef, useState } from 'react';

import { RibbonDialog, RibbonField } from '../../editor/ribbon/controls.tsx';
import { openDialog } from '../../editor/ribbon/hosts.tsx';
import { Select } from '../../editor/ribbon/Select.tsx';
import { DIALOG } from '../ui/index.ts';
import { type FontFace, validFace } from './fontFile.ts';
import './io.css';
import type { EditorInstance } from '../../host.tsx';

export type FaceAsk = { name: string; face: FontFace };

/** A typed weight as the engine takes it: "100–900" and "100, 900" are "100 900". */
const weightOf = (text: string) =>
  text
    .trim()
    .toLowerCase()
    .replace(/^normal$|^regular$/, '400')
    .replace(/^bold$/, '700')
    .replace(/\s*[-–—,]\s*|\s+/g, ' ');

/** Typed variation settings: curly quotes as straight ones, a bare tag quoted. */
const settingsOf = (text: string) =>
  text
    .trim()
    .replace(/[“”‘’']/g, '"')
    .replace(/(^|,)\s*([A-Za-z0-9]{4})\s+(?=[-+.\d])/g, '$1"$2" ');

const faceOf = (face: FontFace): FontFace => {
  const settings = settingsOf(face.variationSettings ?? '');
  return {
    family: face.family.trim(),
    weight: weightOf(face.weight),
    style: face.style,
    ...(settings && { variationSettings: settings }),
  };
};

/** Asks for the faces of `asks`, in order; null when cancelled. */
export function askFontFaces(
  asks: readonly FaceAsk[],
  editor?: EditorInstance,
): Promise<FontFace[] | null> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (faces: FontFace[] | null) => {
      if (settled) return;
      settled = true;
      resolve(faces);
    };
    openDialog(
      (close) => (
        <FontFaces
          asks={asks}
          close={() => {
            close();
            done(null);
          }}
          submit={(faces) => {
            close();
            done(faces);
          }}
          gone={() => done(null)}
        />
      ),
      editor,
    );
  });
}

function FontFaces({
  asks,
  close,
  submit,
  gone,
}: {
  asks: readonly FaceAsk[];
  close: () => void;
  submit: (faces: FontFace[]) => void;
  gone: () => void;
}) {
  const [faces, setFaces] = useState(() => asks.map((a) => a.face));
  // Another dialog opened in its place ends the ask as a cancel would (a remount, as React's
  // strict mode makes, does not).
  const goneRef = useRef(gone);
  const mounts = useRef(0);
  useEffect(() => {
    const counter = mounts;
    const done = goneRef.current;
    const mine = ++counter.current;
    return () => {
      setTimeout(() => {
        if (counter.current === mine) done();
      });
    };
  }, []);
  const set = (i: number, part: Partial<FontFace>) =>
    setFaces((all) => all.map((f, j) => (j === i ? { ...f, ...part } : f)));
  const ready = faces.map((f) => validFace(faceOf(f)));
  return (
    <RibbonDialog
      title={asks.length === 1 ? 'Add Font' : 'Add Fonts'}
      className={`${DIALOG} canvas-font-dialog`}
      close={close}
      action="Add"
      disabled={!ready.every(Boolean)}
      submit={() => submit(faces.map(faceOf))}
    >
      {asks.map((ask, i) => {
        const face = faces[i] ?? ask.face;
        const family = face.family.trim();
        const { variationSettings, ...rest } = faceOf(face);
        const weightOk = validFace({ ...rest, family: 'x' });
        const settingsOk =
          variationSettings === undefined ||
          validFace({ ...rest, family: 'x', weight: '400', variationSettings });
        return (
          <fieldset key={i} className="canvas-font-face">
            <legend title={ask.name}>{ask.name}</legend>
            <RibbonField label="Family">
              <input
                data-dialog-initial={i === 0 || undefined}
                value={face.family}
                maxLength={100}
                spellCheck={false}
                aria-invalid={!family || family.length > 100 || undefined}
                onChange={(e) => set(i, { family: e.currentTarget.value })}
              />
            </RibbonField>
            <RibbonField label="Weight">
              <input
                value={face.weight}
                spellCheck={false}
                aria-invalid={!weightOk || undefined}
                onChange={(e) => set(i, { weight: e.currentTarget.value })}
              />
            </RibbonField>
            <RibbonField label="Style">
              <Select
                label="Style"
                value={face.style}
                options={[
                  { value: 'normal', label: 'Normal' },
                  { value: 'italic', label: 'Italic' },
                ]}
                onChange={(style) => set(i, { style })}
              />
            </RibbonField>
            <RibbonField label="Variation settings">
              <input
                value={face.variationSettings ?? ''}
                placeholder={'"opsz" 36'}
                spellCheck={false}
                aria-invalid={!settingsOk || undefined}
                onChange={(e) => set(i, { variationSettings: e.currentTarget.value })}
              />
            </RibbonField>
          </fieldset>
        );
      })}
    </RibbonDialog>
  );
}
