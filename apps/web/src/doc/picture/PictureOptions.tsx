import type { DocPictureSize } from '@usual-office/core';
import { type ReactNode, useState } from 'react';

import { dataUrlForImage } from '../../image.ts';
import { useEditor } from '../../editor/editor.tsx';
import { RibbonDialog, RibbonField } from '../../editor/ribbon/controls.tsx';
import { openDialog } from '../../editor/ribbon/hosts.tsx';
import { ObjectMenu, type useObjectMenu } from '../../editor/ribbon/insert/ObjectMenu.tsx';
import type { PictureChange } from './edits.ts';
import { choosePicture, type Crop, type Picture, readPicture, transformPicture } from './files.ts';

export function PictureOptions({
  menu,
  picture,
  begin,
  limits,
}: {
  menu: ReturnType<typeof useObjectMenu>;
  picture: Picture;
  begin: () => (change: PictureChange) => void;
  limits: () => DocPictureSize | undefined;
}) {
  const { setError, focusEditor } = useEditor();
  function dialog(render: (commit: ReturnType<typeof begin>, close: () => void) => ReactNode) {
    const commit = begin();
    openDialog((close) =>
      render(commit, () => {
        close();
        queueMicrotask(focusEditor);
      }),
    );
  }

  async function replace(commit: (change: PictureChange) => void, pending: Promise<Picture>) {
    try {
      commit({ replacement: await pending });
    } catch (error) {
      setError({
        operation: 'insertText',
        message: error instanceof Error ? error.message : 'This picture could not be edited.',
      });
    }
  }

  return (
    <ObjectMenu
      menu={menu}
      label="Picture options"
      entries={() => [
        {
          label: 'Edit Alt Text…',
          run: () => {
            dialog((commit, close) => (
              <AltText picture={picture} close={close} apply={(alt) => commit({ alt })} />
            ));
          },
        },
        {
          label: 'Size…',
          icon: 'doc:actual-size',
          run: () => {
            const limit = limits();
            if (!limit) return;
            dialog((commit, close) => (
              <SizeDialog
                picture={picture}
                limit={limit}
                close={close}
                apply={(size) => commit({ size })}
              />
            ));
          },
        },
        {
          label: 'Crop…',
          run: () => {
            dialog((commit, close) => (
              <CropDialog
                picture={picture}
                close={close}
                apply={(crop) => void replace(commit, transformPicture(picture, crop))}
              />
            ));
          },
        },
        {
          label: 'Rotate Right',
          icon: 'insert:rotate-right',
          run: () => void replace(begin(), transformPicture(picture, 'rotateRight')),
        },
        {
          label: 'Replace Picture…',
          icon: 'insert:pictures',
          run: () => {
            const commit = begin();
            choosePicture(
              (file) =>
                void replace(
                  commit,
                  readPicture(file).then((next) => ({
                    ...next,
                    width: picture.width,
                    height: picture.height,
                  })),
                ),
            );
          },
        },
      ]}
    />
  );
}

type DialogProps<T> = { picture: Picture; close: () => void; apply: (value: T) => void };

function AltText({ picture, close, apply }: DialogProps<string>) {
  const [alt, setAlt] = useState(picture.alt ?? '');
  return (
    <RibbonDialog
      title="Edit Alt Text"
      close={close}
      submit={() => {
        apply(alt);
        close();
      }}
    >
      <RibbonField label="Alternative text">
        <textarea value={alt} onChange={(event) => setAlt(event.currentTarget.value)} />
      </RibbonField>
    </RibbonDialog>
  );
}

function SizeDialog({
  picture,
  limit,
  close,
  apply,
}: DialogProps<DocPictureSize> & { limit: DocPictureSize }) {
  const [width, setWidth] = useState(String(picture.width));
  const [height, setHeight] = useState(String(picture.height));
  const valid = +width > 0 && +width <= limit.width && +height > 0 && +height <= limit.height;
  return (
    <RibbonDialog
      title="Picture size"
      close={close}
      disabled={!valid}
      submit={() => {
        apply({ width: +width, height: +height });
        close();
      }}
    >
      <RibbonField label="Width (pt)">
        <input
          type="number"
          step="any"
          max={limit.width}
          value={width}
          onChange={(e) => setWidth(e.target.value)}
        />
      </RibbonField>
      <RibbonField label="Height (pt)">
        <input
          type="number"
          step="any"
          max={limit.height}
          value={height}
          onChange={(e) => setHeight(e.target.value)}
        />
      </RibbonField>
    </RibbonDialog>
  );
}

function CropDialog({ picture, close, apply }: DialogProps<Crop>) {
  const [crop, setCrop] = useState({ left: '0', top: '0', right: '0', bottom: '0' });
  const left = Number(crop.left),
    right = Number(crop.right),
    top = Number(crop.top),
    bottom = Number(crop.bottom);
  const valid =
    [left, right, top, bottom].every((n) => Number.isFinite(n) && n >= 0) &&
    left + right < 100 &&
    top + bottom < 100 &&
    left + right + top + bottom > 0;
  return (
    <RibbonDialog
      title="Crop picture"
      close={close}
      disabled={!valid}
      submit={() => {
        apply({ left, right, top, bottom });
        close();
      }}
    >
      <div className="doc-crop-preview">
        <img
          src={dataUrlForImage(picture)}
          alt="Crop preview"
          style={{
            aspectRatio: picture.width / picture.height,
            clipPath: `inset(${top}% ${right}% ${bottom}% ${left}%)`,
          }}
        />
      </div>
      {(['left', 'top', 'right', 'bottom'] as const).map((side) => (
        <RibbonField key={side} label={side.charAt(0).toUpperCase() + side.slice(1) + ' (%)'}>
          <input
            type="number"
            min="0"
            max="100"
            step="any"
            value={crop[side]}
            onChange={(e) => setCrop({ ...crop, [side]: e.target.value })}
          />
        </RibbonField>
      ))}
    </RibbonDialog>
  );
}
