import { createPortal } from 'react-dom';
import { styleGallery } from './styles.tsx';
import type { DocPictureSize } from '@usual-office/core/docs';
import { type ReactNode, useState } from 'react';

import { dataUrlForImage } from '../../image.ts';
import { useEditorCommands } from '../../editor/editor.tsx';
import { RibbonDialog, RibbonField } from '../../editor/ribbon/controls.tsx';
import { openDialog } from '../../editor/ribbon/hosts.tsx';
import { ObjectMenu, type useObjectMenu } from '../../editor/ribbon/insert/ObjectMenu.tsx';
import type { PictureChange } from './edits.ts';
import { choosePicture, type Crop, type Picture, readPicture, transformPicture } from './files.ts';

import type { DrawingAnchor, PictureBorder } from '@usual-office/core/docs';
import type { MenuEntry } from '../../editor/ribbon/menu.tsx';
import { docStateOf } from '../docState.ts';
import { type EditorInstance, useEditorInstance } from '../../host.tsx';
import { newComment } from '../review/actions.ts';
import { floating, wrapChoices } from './placement.ts';
import { pixels } from '../pages.ts';
import { isBuiltIn } from '../../extensions/registry.ts';

const WRAP_ICONS: Record<(typeof wrapChoices)[number][0], string> = {
  'In Line with Text': 'picture:wrap-inline',
  Square: 'picture:wrap-square',
  Tight: 'picture:wrap-tight',
  Through: 'picture:wrap-through',
  'Top and Bottom': 'picture:wrap-top-bottom',
  'Behind Text': 'picture:wrap-behind',
  'In Front of Text': 'picture:wrap-front',
};
export type PictureTools = {
  picture: Picture;
  begin: () => (change: PictureChange) => void;
  limits: () => DocPictureSize | undefined;
};
export function pictureCommands(
  { picture, begin, limits }: PictureTools,
  {
    setError,
    focusEditor,
    model,
  }: Pick<ReturnType<typeof useEditorCommands>, 'setError' | 'focusEditor' | 'model'>,
  /** The editor the picture is in. */
  editor: EditorInstance,
) {
  const docState = docStateOf(editor);
  const cropHandles = () => docState.set({ cropping: !docState.view().cropping });
  // A new or changed picture's bytes are kept in the document's store.
  const assets = model.assetStore;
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

  function alter(replacement: Picture) {
    begin()({ replacement });
  }
  function withAnchor(anchor?: DrawingAnchor) {
    const { anchor: _old, ...base } = picture;
    alter(anchor ? { ...base, anchor } : base);
  }
  const anchor = picture.anchor ?? floating();
  const wrap: MenuEntry[] = wrapChoices.map(([label, value]) => ({
    label,
    icon: WRAP_ICONS[label],
    checked: picture.anchor?.wrap === value,
    run: () => withAnchor(value ? { ...anchor, wrap: value } : undefined),
  }));
  wrap.push(
    { type: 'divider' },
    ...['Move with text', 'Fix position on page'].map((label, i) => ({
      label,
      icon: i ? 'picture:fix-position' : 'picture:move-with-text',
      disabled: !picture.anchor,
      checked:
        !!picture.anchor && ['page', 'margin'].includes(anchor.vertical.relativeFrom) === (i === 1),
      run: () => {
        const frame = editor.root.current?.querySelector<HTMLElement>(
          '.doc-picture[data-selected]',
        );
        const paragraph = frame?.closest('p');
        const paper = frame
          ?.closest('.doc-pages')
          ?.querySelectorAll('.doc-page')
          .item(Number(paragraph?.dataset['drawingPage'] ?? 0));
        if (!frame || !paragraph || !paper) return;
        const zoom =
          paper.getBoundingClientRect().width / parseFloat(getComputedStyle(paper).width);
        const top = (i ? paper : paragraph).getBoundingClientRect().top;
        withAnchor({
          ...anchor,
          vertical: {
            relativeFrom: i ? 'page' : 'paragraph',
            offset: (frame.getBoundingClientRect().top - top) / (zoom * pixels(1)),
          },
        });
      },
    })),
  );
  const align: MenuEntry[] = ['left', 'center', 'right'].map((value) => ({
    label: 'Align ' + value[0]?.toUpperCase() + value.slice(1),
    icon: 'picture:align-' + value,
    run: () =>
      withAnchor({ ...anchor, horizontal: { relativeFrom: 'column', align: value, offset: 0 } }),
  }));
  const position: MenuEntry[] = ['top', 'center', 'bottom'].flatMap((vertical) =>
    ['left', 'center', 'right'].map((horizontal) => ({
      label: [vertical, horizontal].join(' '),
      icon: `picture:position-${vertical === 'center' ? 'middle' : vertical}-${horizontal}`,
      run: () =>
        withAnchor({
          ...anchor,
          horizontal: { relativeFrom: 'margin', align: horizontal, offset: 0 },
          vertical: { relativeFrom: 'margin', align: vertical, offset: 0 },
        }),
    })),
  );
  function layer(by: number) {
    const current = anchor.layer ?? 0;
    let neighbor: number | undefined;
    for (const paragraph of docState.view().index?.paragraphs ?? []) {
      for (const run of paragraph.runs ?? []) {
        const obj = run.object;
        if (obj?.kind !== 'picture' && obj?.kind !== 'shape') continue;
        const other = obj.anchor?.layer;
        if (other === undefined || (other - current) * by <= 0) continue;
        if (neighbor === undefined || (other - neighbor) * by < 0) neighbor = other;
      }
    }
    withAnchor({ ...anchor, layer: Math.min(4294967295, Math.max(0, (neighbor ?? current) + by)) });
  }
  const changePicture = () => {
    const commit = begin();
    choosePicture(
      (file) =>
        void replace(
          commit,
          readPicture(file, assets).then((next) => {
            const { original: _original, ...base } = picture;
            return { ...base, ...next, width: picture.width, height: picture.height };
          }),
        ),
    );
  };
  const rotate = (transform: Parameters<typeof transformPicture>[1]) =>
    void replace(begin(), transformPicture(picture, transform, assets));
  const alt = () =>
    dialog((commit, close) => (
      <AltText
        picture={picture}
        close={close}
        apply={(value) => commit({ replacement: { ...picture, ...value } })}
      />
    ));
  const size = () => {
    const limit = limits();
    if (limit)
      dialog((commit, close) => (
        <SizeDialog
          picture={picture}
          limit={limit}
          close={close}
          apply={(value) => commit({ replacement: { ...picture, ...value } })}
        />
      ));
  };
  const format = () =>
    dialog((commit, close) => (
      <FormatPane
        picture={picture}
        close={close}
        apply={({ rotation, alt: description, decorative }) => {
          if (rotation)
            void replace(
              commit,
              transformPicture(picture, rotation, assets).then((result) => ({
                ...result,
                alt: description,
                decorative,
              })),
            );
          else commit({ replacement: { ...picture, alt: description, decorative } });
        }}
      />
    ));
  const crop = () =>
    dialog((commit, close) => (
      <CropDialog
        picture={picture}
        close={close}
        apply={(value) => void replace(commit, transformPicture(picture, value, assets))}
      />
    ));
  const reset = () => {
    const { original, border: _border, appearance: _appearance, ...base } = picture;
    alter({ ...base, ...original });
  };
  const setBorder = (border?: PictureBorder) => {
    const { border: _border, ...base } = picture;
    alter(border ? { ...base, border } : base);
  };
  const border = picture.border ?? { width: 1, color: '#242424', style: 'single' };
  const borderMenu: MenuEntry[] = [
    {
      label: 'Color',
      icon: 'border-color',
      submenu: ['#242424', '#FFFFFF', '#185ABD', '#C00000', '#548235', '#ED7D31'].map((color) => ({
        label: color,
        style: { borderLeft: '12px solid ' + color },
        run: () => setBorder({ ...border, color }),
      })),
    },
    {
      label: 'Weight',
      icon: 'doc:border-weight',
      submenu: [0.5, 1, 1.5, 2.25, 3, 4.5, 6].map((width) => ({
        label: width + ' pt',
        run: () => setBorder({ ...border, width }),
      })),
    },
    {
      label: 'Dashes',
      icon: 'border-style',
      submenu: (['single', 'dashed', 'dotted'] as const).map((style) => ({
        label: style === 'single' ? 'Solid' : style === 'dashed' ? 'Dash' : 'Dot',
        run: () => setBorder({ ...border, style }),
      })),
    },
    { label: 'No Outline', icon: 'no-fill', run: () => setBorder() },
  ];
  const styles = styleGallery(picture, alter);
  const rotateMenu: MenuEntry[] = [
    { label: 'Rotate Right 90°', icon: 'insert:rotate-right', run: () => rotate(90) },
    { label: 'Rotate Left 90°', icon: 'insert:rotate-left', run: () => rotate(-90) },
    { label: 'Flip Vertical', icon: 'insert:flip-vertical', run: () => rotate('flipVertical') },
    {
      label: 'Flip Horizontal',
      icon: 'insert:flip-horizontal',
      run: () => rotate('flipHorizontal'),
    },
  ];

  const actions = docState.view().actions;
  const entries: MenuEntry[] = [
    { label: 'Cut', icon: 'cut', run: () => void actions?.cut() },
    { label: 'Copy', icon: 'copy', run: () => void actions?.copy() },
    {
      label: 'Paste Options',
      icon: 'paste',
      submenu: [
        {
          label: 'Keep Source Formatting',
          icon: 'paste-formatting',
          run: () => void actions?.paste('keep'),
        },
        {
          label: 'Merge Formatting',
          icon: 'doc:paste-merge',
          run: () => void actions?.paste('merge'),
        },
        { label: 'Paste Text Only', icon: 'paste-values', run: () => void actions?.paste('text') },
      ],
    },
    { type: 'divider' },
    { label: 'Change Picture…', icon: 'insert:pictures', run: changePicture },
    { label: 'Group…', icon: 'picture:group', disabled: true },
    { label: 'Wrap Text', icon: 'picture:wrap-text', submenu: wrap },
    { label: 'Edit Alt Text…', icon: 'picture:alt-text', run: alt },
    { label: 'Size and Position…', icon: 'doc:actual-size', run: size },
    { label: 'Format Picture', icon: 'picture:format-picture', run: format },
    { label: 'Crop…', icon: 'picture:crop', run: crop },
    { label: 'Rotate Right', icon: 'insert:rotate-right', run: () => rotate(90) },
    { label: 'Reset Picture', icon: 'picture:reset-picture', run: reset },
    ...(docState.editor === undefined || isBuiltIn(docState.editor, 'usual-office.comments')
      ? [
          { type: 'divider' as const },
          { label: 'New Comment', icon: 'review:new-comment', run: () => newComment(docState) },
        ]
      : []),
  ];
  return {
    entries,
    format,
    changePicture,
    alt,
    size,
    crop,
    cropHandles,
    rotate,
    rotateMenu,
    wrap,
    align,
    position,
    layer,
    reset,
    styles,
    borderMenu,
  };
}

export function PictureOptions({
  menu,
  layoutOnly,
  ...tools
}: PictureTools & { menu: ReturnType<typeof useObjectMenu>; layoutOnly: boolean }) {
  const commands = useEditorCommands();
  const instance = useEditorInstance();
  return createPortal(
    <ObjectMenu
      menu={menu}
      label={layoutOnly ? 'Layout Options' : 'Picture options'}
      entries={() => {
        const shown = pictureCommands(tools, commands, instance);
        return layoutOnly ? shown.wrap : shown.entries;
      }}
    />,
    instance.root.current?.querySelector('.editor') ?? document.body,
  );
}

type DialogProps<T> = { picture: Picture; close: () => void; apply: (value: T) => void };

function FormatPane({
  picture,
  close,
  apply,
}: DialogProps<{ rotation: number; alt: string; decorative: boolean }>) {
  const [angle, setAngle] = useState('0');
  const [alt, setAlt] = useState(picture.alt ?? '');
  const [decorative, setDecorative] = useState(!!picture.decorative);
  return (
    <RibbonDialog
      title="Format Picture"
      modeless
      className="doc-picture-pane"
      close={close}
      disabled={!angle || !Number.isFinite(+angle)}
      submit={() => {
        apply({ rotation: +angle, alt, decorative });
        close();
      }}
    >
      <RibbonField label="Rotation (degrees)">
        <input type="number" value={angle} onChange={(e) => setAngle(e.target.value)} />
      </RibbonField>
      <RibbonField label="Alternative text">
        <textarea disabled={decorative} value={alt} onChange={(e) => setAlt(e.target.value)} />
      </RibbonField>
      <label>
        <input
          type="checkbox"
          checked={decorative}
          onChange={(e) => setDecorative(e.target.checked)}
        />
        Mark as decorative
      </label>
    </RibbonDialog>
  );
}

function AltText({ picture, close, apply }: DialogProps<{ alt: string; decorative: boolean }>) {
  const [alt, setAlt] = useState(picture.alt ?? '');
  const [decorative, setDecorative] = useState(!!picture.decorative);
  return (
    <RibbonDialog
      modeless
      className="doc-picture-pane"
      title="Edit Alt Text"
      close={close}
      submit={() => {
        apply({ alt, decorative });
        close();
      }}
    >
      <RibbonField label="Alternative text">
        <textarea
          disabled={decorative}
          value={alt}
          onChange={(event) => setAlt(event.currentTarget.value)}
        />
      </RibbonField>
      <label>
        <input
          type="checkbox"
          checked={decorative}
          onChange={(e) => setDecorative(e.target.checked)}
        />{' '}
        Mark as decorative
      </label>
    </RibbonDialog>
  );
}

const positionedAxis = (old: DrawingAnchor['horizontal'], input: string) =>
  input === String(old.offset ?? 0)
    ? old
    : { relativeFrom: old.relativeFrom, offset: Number(input) };

function SizeDialog({
  picture,
  limit,
  close,
  apply,
}: DialogProps<DocPictureSize & { anchor?: DrawingAnchor }> & { limit: DocPictureSize }) {
  const [width, setWidth] = useState(String(picture.width));
  const [height, setHeight] = useState(String(picture.height));
  const [horizontal, setHorizontal] = useState(String(picture.anchor?.horizontal.offset ?? 0));
  const [vertical, setVertical] = useState(String(picture.anchor?.vertical.offset ?? 0));
  const [locked, setLocked] = useState(true);
  const [ratio, setRatio] = useState(picture.width / picture.height);
  const valid = +width > 0 && +width <= limit.width && +height > 0 && +height <= limit.height;
  return (
    <RibbonDialog
      title="Picture size"
      close={close}
      disabled={!valid}
      submit={() => {
        const anchor = picture.anchor;
        apply({
          width: +width,
          height: +height,
          ...(anchor && {
            anchor: {
              ...anchor,
              horizontal: positionedAxis(anchor.horizontal, horizontal),
              vertical: positionedAxis(anchor.vertical, vertical),
            },
          }),
        });
        close();
      }}
    >
      <RibbonField label="Width (pt)">
        <input
          type="number"
          step="any"
          max={limit.width}
          value={width}
          onChange={(e) => {
            setWidth(e.target.value);
            if (locked) setHeight(String(+e.target.value / ratio));
          }}
        />
      </RibbonField>
      <RibbonField label="Height (pt)">
        <input
          type="number"
          step="any"
          max={limit.height}
          value={height}
          onChange={(e) => {
            setHeight(e.target.value);
            if (locked) setWidth(String(+e.target.value * ratio));
          }}
        />
      </RibbonField>
      <label>
        <input
          type="checkbox"
          checked={locked}
          onChange={(e) => {
            if (!locked && valid) setRatio(+width / +height);
            setLocked(e.target.checked);
          }}
        />{' '}
        Lock aspect ratio
      </label>
      {picture.anchor && (
        <>
          <RibbonField label="Horizontal position (pt)">
            <input
              type="number"
              step="any"
              value={horizontal}
              onChange={(e) => setHorizontal(e.target.value)}
            />
          </RibbonField>
          <RibbonField label="Vertical position (pt)">
            <input
              type="number"
              step="any"
              value={vertical}
              onChange={(e) => setVertical(e.target.value)}
            />
          </RibbonField>
        </>
      )}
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
