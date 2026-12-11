// The Format Picture pane as PowerPoint for the web has it (`144-` to `146-`): Picture
// Corrections, Picture Transparency, Crop, Shadow and Reflection, each folding.
import type { Op } from '@usual-office/core/slides';

import { MenuButton, openPane } from '../../editor/ribbon/controls.tsx';
import { run, selectedObjects } from '../commands.ts';
import {
  effectsSet,
  type Reflection,
  reflectionOf,
  Section,
  type Shadow,
  shadowOf,
  Slider,
  Switch,
} from '../FormatPane.tsx';
import { useDeckVersion } from '../hooks.ts';
import { colorMenu } from '../menus.tsx';
import { drawnLook, PX_PER_INCH, themeSwatches } from '../shapeCommands.ts';
import type { SlidesBook } from '../slidesBook.ts';
import { type SlidesView, useView } from '../view.ts';
import { pictureOf, selectedPicture } from './PictureTab.tsx';

type Env = { book: SlidesBook; view: SlidesView };

const pct = (v: number) => Math.round(v * 100);

const field = (label: string, px: number, commit: (px: number) => void) => {
  const value = `${(px / PX_PER_INCH).toFixed(2)}"`;
  return (
    <label className="sl-pane-row">
      <span>{label}</span>
      <input
        key={value}
        defaultValue={value}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
        onBlur={(e) => {
          const next = Number.parseFloat(e.currentTarget.value.replace(/["in\s]/g, ''));
          if (Number.isFinite(next) && e.currentTarget.value !== value) commit(next * PX_PER_INCH);
        }}
      />
    </label>
  );
};

function FormatPicturePane({ book, view }: Env) {
  useDeckVersion(book);
  useView(view, (s) => s.objects);
  const slide = useView(view, (s) => s.slide);
  const id = selectedPicture(book, view);
  const picture = pictureOf(book, id);
  const object = selectedObjects(book, view)[0];
  if (!id || !picture || !object) return null;
  const update = (set: Record<string, unknown>, key?: string) =>
    run(book, [{ type: 'updateShape', shape: id, set } as Op], key);
  const adjust = (part: string, value: number, key: string) =>
    update({ adjust: { [part]: value } }, `${key}:${id}`);
  const seal = () => book.seal();

  const crop = picture.crop ?? { left: 0, top: 0, right: 0, bottom: 0 };
  const whole = {
    width: object.width / Math.max(0.01, 1 - (crop.left ?? 0) - (crop.right ?? 0)),
    height: object.height / Math.max(0.01, 1 - (crop.top ?? 0) - (crop.bottom ?? 0)),
  };
  // Crop position: the cropped box's place in the whole picture, keeping its size.
  const setCrop = (left: number, top: number, width: number, height: number) => {
    const l = left / whole.width;
    const t = top / whole.height;
    update({
      width,
      height,
      crop: {
        left: l,
        top: t,
        right: 1 - l - width / whole.width,
        bottom: 1 - t - height / whole.height,
      },
    });
  };
  const left = (crop.left ?? 0) * whole.width;
  const top = (crop.top ?? 0) * whole.height;

  const look = drawnLook(book, slide, id);
  const shadow = shadowOf(look?.effects);
  const reflection = reflectionOf(look?.effects);
  const setShadow = (next: Partial<Shadow>, key?: string) =>
    update(effectsSet({ ...shadow, on: true, ...next }, reflection, look?.effects), key);
  const setReflection = (next: Partial<Reflection>, key?: string) =>
    update(effectsSet(shadow, { ...reflection, on: true, ...next }, look?.effects), key);

  return (
    <div className="sl-pane sl-format-picture">
      <Section title="Picture Corrections" open>
        <Slider
          label="Brightness"
          value={pct(picture.brightness)}
          min={-100}
          max={100}
          unit="%"
          onChange={(v) => adjust('brightness', v / 100, 'brightness')}
          onDone={seal}
        />
        <Slider
          label="Contrast"
          value={pct(picture.contrast)}
          min={-100}
          max={100}
          unit="%"
          onChange={(v) => adjust('contrast', v / 100, 'contrast')}
          onDone={seal}
        />
        <Slider
          label="Saturation"
          value={pct(picture.saturation)}
          max={400}
          unit="%"
          onChange={(v) => adjust('saturation', v / 100, 'saturation')}
          onDone={seal}
        />
      </Section>
      <Section title="Picture Transparency">
        <Slider
          label="Transparency"
          value={pct(picture.transparency)}
          max={100}
          unit="%"
          onChange={(v) => adjust('transparency', v / 100, 'transparency')}
          onDone={seal}
        />
      </Section>
      <Section title="Crop">
        <div id="sl-format-picture-crop">
          {field('Width', object.width, (px) => setCrop(left, top, px, object.height))}
          {field('Height', object.height, (px) => setCrop(left, top, object.width, px))}
          {field('Left', left, (px) => setCrop(px, top, object.width, object.height))}
          {field('Top', top, (px) => setCrop(left, px, object.width, object.height))}
        </div>
      </Section>
      <Section title="Shadow">
        <Switch
          label="Add Shadow"
          checked={shadow.on}
          onChange={(on) => update(effectsSet({ ...shadow, on }, reflection, look?.effects))}
        />
        <div className="sl-pane-row">
          <span>Color</span>
          <MenuButton
            label="Shadow Color"
            icon="fill-color"
            menuRole="dialog"
            menuClassName="x-color-menu"
            menu={() =>
              colorMenu({
                value: shadow.color,
                theme: themeSwatches(book),
                onPick: (color) => color && setShadow({ color }),
              })
            }
          />
        </div>
        <Slider
          label="Transparency"
          value={shadow.transparency}
          max={100}
          unit="%"
          onChange={(v) => setShadow({ transparency: v }, 'shadow-transparency')}
          onDone={seal}
        />
        <Slider
          label="Blur"
          value={shadow.blur}
          max={100}
          unit="pt"
          onChange={(v) => setShadow({ blur: v }, 'shadow-blur')}
          onDone={seal}
        />
        <Slider
          label="Angle"
          value={shadow.angle}
          max={359}
          unit="°"
          onChange={(v) => setShadow({ angle: v }, 'shadow-angle')}
          onDone={seal}
        />
        <Slider
          label="Distance"
          value={shadow.distance}
          max={200}
          unit="pt"
          onChange={(v) => setShadow({ distance: v }, 'shadow-distance')}
          onDone={seal}
        />
      </Section>
      <Section title="Reflection">
        <Switch
          label="Add Reflection"
          checked={reflection.on}
          onChange={(on) => update(effectsSet(shadow, { ...reflection, on }, look?.effects))}
        />
        <Slider
          label="Transparency"
          value={reflection.transparency}
          max={100}
          unit="%"
          onChange={(v) => setReflection({ transparency: v }, 'reflection-transparency')}
          onDone={seal}
        />
        <Slider
          label="Size"
          value={reflection.size}
          max={100}
          unit="%"
          onChange={(v) => setReflection({ size: v }, 'reflection-size')}
          onDone={seal}
        />
        <Slider
          label="Blur"
          value={reflection.blur}
          max={100}
          unit="pt"
          onChange={(v) => setReflection({ blur: v }, 'reflection-blur')}
          onDone={seal}
        />
        <Slider
          label="Distance"
          value={reflection.distance}
          max={100}
          unit="pt"
          onChange={(v) => setReflection({ distance: v }, 'reflection-distance')}
          onDone={seal}
        />
      </Section>
    </div>
  );
}

/** Format Picture (and Crop ⌄ › More Crop Options): the Format Picture pane. */
export function openFormatPicture(book: SlidesBook, view: SlidesView): void {
  openPane(
    {
      id: 'slides-format-picture',
      title: 'Format Picture',
      render: () => <FormatPicturePane book={book} view={view} />,
    },
    view.editor,
  );
}
