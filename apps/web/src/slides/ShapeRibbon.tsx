// The contextual Shape tab (SLIDES-RIBBON-009) and the drawing controls Home shares with it
// (SLIDES-RIBBON-002): Shape Styles, Shape Fill, Shape Outline, Arrange, Alt Text and size.
import type { ShapeStyleView } from '@usual-office/core/slides';
import type { CSSProperties, ReactNode } from 'react';

import {
  Button,
  Gallery,
  Group,
  Icon,
  MenuButton,
  RibbonTab,
  Tiles,
} from '../editor/ribbon/controls.tsx';
import { colorEntries } from '../editor/ribbon/home/colors.tsx';
import { openPane } from '../editor/ribbon/hosts.tsx';
import type { MenuEntry } from '../editor/ribbon/menu.tsx';
import { run, selectedObjects } from './commands.ts';
import { openFormatShape } from './FormatPane.tsx';
import { useDeckVersion } from './hooks.ts';
import {
  align,
  distribute,
  drawnLook,
  flip,
  group,
  PX_PER_INCH,
  resize,
  restack,
  rotate,
  schemeHex,
  setFill,
  setLine,
  setLineColor,
  setShapeStyle,
  themeSwatches,
  ungroup,
} from './shapeCommands.ts';
import { shapeEntries } from './ShapesGallery.tsx';
import type { SlidesBook } from './slidesBook.ts';
import { type SlidesView, useView } from './view.ts';

type Env = { book: SlidesBook; view: SlidesView };

/** A gallery shown in the ribbon: its first tiles inline, then ⌄ for all of them. */
export function InlineGallery<T>({
  label,
  items,
  inline,
  columns,
  name,
  render,
  onPick,
  current,
  more = [],
  disabled,
}: {
  label: string;
  items: T[];
  inline: number;
  columns: number;
  name: (item: T) => string;
  render: (item: T) => ReactNode;
  onPick: (item: T) => void;
  current?: ((item: T) => boolean) | undefined;
  more?: MenuEntry[];
  disabled?: boolean | undefined;
}) {
  return (
    <div className="sl-inline-gallery" role="group" aria-label={label}>
      {items.slice(0, inline).map((item) => (
        <button
          key={name(item)}
          type="button"
          className="sl-inline-tile"
          aria-label={name(item)}
          aria-pressed={current ? current(item) : undefined}
          data-tip={name(item)}
          disabled={disabled}
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => onPick(item)}
        >
          {render(item)}
        </button>
      ))}
      <Gallery
        label={label}
        chevron
        disabled={disabled}
        menu={() => [
          {
            type: 'custom',
            label,
            render: () => (
              <Tiles
                label={label}
                items={items}
                columns={columns}
                name={name}
                render={render}
                onPick={(item) => onPick(item)}
              />
            ),
          },
          ...more,
        ]}
      />
    </div>
  );
}

/** A shape style drawn in the deck's theme: its fill, line and text colour. */
function StyleTile({ book, style }: { book: SlidesBook; style: ShapeStyleView }) {
  const s = style.style;
  const fill = schemeHex(book, s.fill?.color);
  const line = s.line && s.line.index > 0 ? schemeHex(book, s.line.color) : 'transparent';
  const text = schemeHex(book, s.font?.color);
  return (
    <span
      className="sl-style-tile"
      style={{ background: fill, borderColor: line, color: text } as CSSProperties}
    >
      Abc
    </span>
  );
}

const shapeLike = (book: SlidesBook, view: SlidesView) =>
  selectedObjects(book, view).filter(
    (o) => o.kind === 'shape' || o.kind === 'textBox' || o.kind === 'connector',
  );

export function ShapeStylesGallery({
  book,
  view,
  inline,
  label = 'Shape Styles',
}: Env & { inline: number; label?: string }) {
  useDeckVersion(book);
  useView(view, (s) => s.objects);
  let styles: ShapeStyleView[] = [];
  try {
    styles = book.deck.shapeStyles();
  } catch {
    styles = [];
  }
  const off = !shapeLike(book, view).length;
  if (!inline)
    return (
      <Gallery
        label={label}
        icon="cell-styles"
        text
        disabled={off}
        menu={() => [
          {
            type: 'custom',
            label,
            render: () => (
              <Tiles
                label={label}
                items={styles}
                columns={7}
                name={(s) => s.name}
                render={(s) => <StyleTile book={book} style={s} />}
                onPick={(s) => setShapeStyle(book, view, s.style)}
              />
            ),
          },
        ]}
      />
    );
  return (
    <InlineGallery
      label={label}
      items={styles}
      inline={inline}
      columns={7}
      name={(s) => s.name}
      render={(s) => <StyleTile book={book} style={s} />}
      onPick={(s) => setShapeStyle(book, view, s.style)}
      disabled={off}
    />
  );
}

const WEIGHTS = [0.25, 0.5, 0.75, 1, 1.5, 2.25, 3, 4.5, 6];
const DASHES: [string, string][] = [
  ['solid', 'Solid'],
  ['sysDot', 'Round Dot'],
  ['sysDash', 'Square Dot'],
  ['dash', 'Dash'],
  ['dashDot', 'Dash Dot'],
  ['lgDash', 'Long Dash'],
  ['lgDashDot', 'Long Dash Dot'],
  ['lgDashDotDot', 'Long Dash Dot Dot'],
];
const ARROWS: [string, { head?: string; tail?: string }][] = [
  ['No Arrows', {}],
  ['Arrow at End', { tail: 'triangle' }],
  ['Arrow at Start', { head: 'triangle' }],
  ['Arrows at Both Ends', { head: 'triangle', tail: 'triangle' }],
  ['Open Arrow at End', { tail: 'arrow' }],
  ['Oval at Both Ends', { head: 'oval', tail: 'oval' }],
];

export function ShapeFillButton({ book, view }: Env) {
  useDeckVersion(book);
  const objects = useView(view, (s) => s.objects);
  const slide = useView(view, (s) => s.slide);
  const look = drawnLook(book, slide, objects[0]);
  const value = look?.fill?.type === 'solid' ? look.fill.color.slice(0, 7) : undefined;
  return (
    <MenuButton
      label="Shape Fill"
      icon="fill-color"
      disabled={!objects.length}
      menuRole="dialog"
      menuClassName="x-color-menu"
      menu={() =>
        colorEntries({
          value,
          none: 'No Fill',
          theme: themeSwatches(book),
          onPick: (color) => setFill(book, view, color),
        })
      }
    />
  );
}

export function ShapeOutlineButton({ book, view }: Env) {
  useDeckVersion(book);
  const objects = useView(view, (s) => s.objects);
  const slide = useView(view, (s) => s.slide);
  const look = drawnLook(book, slide, objects[0]);
  const value = look?.line?.paint.type === 'solid' ? look.line.paint.color.slice(0, 7) : undefined;
  return (
    <MenuButton
      label="Shape Outline"
      icon="border-color"
      disabled={!objects.length}
      menuRole="dialog"
      menuClassName="x-color-menu"
      menu={() => [
        ...colorEntries({
          value,
          none: 'No Fill',
          theme: themeSwatches(book),
          onPick: (color) => setLineColor(book, view, color),
        }).map((e) =>
          e.type === undefined && e.label === 'No Fill' ? { ...e, label: 'No Outline' } : e,
        ),
        { type: 'divider' },
        {
          label: 'Weight',
          submenu: () =>
            WEIGHTS.map((pt) => ({
              label: `${pt} pt`,
              run: () => setLine(book, view, { width: pt }),
            })),
        },
        {
          label: 'Dashes',
          submenu: () =>
            DASHES.map(([dash, label]) => ({ label, run: () => setLine(book, view, { dash }) })),
        },
        {
          label: 'Arrows',
          submenu: () =>
            ARROWS.map(([label, ends]) => ({
              label,
              run: () =>
                setLine(book, view, {
                  head: { type: ends.head ?? 'none' },
                  tail: { type: ends.tail ?? 'none' },
                }),
            })),
        },
      ]}
    />
  );
}

/** Arrange's items: order, grouping, alignment and rotation, then the Selection pane. */
export function arrangeEntries({ book, view }: Env): MenuEntry[] {
  const chosen = selectedObjects(book, view);
  const none = !chosen.length;
  return [
    { type: 'heading', label: 'Order Objects' },
    {
      label: 'Bring to Front',
      icon: 'insert:bring-to-front',
      disabled: none,
      run: () => restack(book, view, 'front'),
    },
    {
      label: 'Send to Back',
      icon: 'insert:send-to-back',
      disabled: none,
      run: () => restack(book, view, 'back'),
    },
    {
      label: 'Bring Forward',
      icon: 'insert:bring-forward',
      disabled: none,
      run: () => restack(book, view, 'forward'),
    },
    {
      label: 'Send Backward',
      icon: 'insert:send-backward',
      disabled: none,
      run: () => restack(book, view, 'backward'),
    },
    { type: 'heading', label: 'Group Objects' },
    {
      label: 'Group',
      icon: 'tabs:group',
      disabled: chosen.length < 2,
      run: () => group(book, view),
    },
    {
      label: 'Ungroup',
      icon: 'tabs:ungroup',
      disabled: !chosen.some((o) => o.kind === 'group'),
      run: () => ungroup(book, view),
    },
    { type: 'heading', label: 'Position Objects' },
    {
      label: 'Align',
      icon: 'picture:align-left',
      disabled: none,
      submenu: () => [
        { label: 'Align Left', icon: 'align-left', run: () => align(book, view, 'left') },
        { label: 'Align Center', icon: 'align-center', run: () => align(book, view, 'center') },
        { label: 'Align Right', icon: 'align-right', run: () => align(book, view, 'right') },
        { label: 'Align Top', icon: 'align-top', run: () => align(book, view, 'top') },
        { label: 'Align Middle', icon: 'align-middle', run: () => align(book, view, 'middle') },
        { label: 'Align Bottom', icon: 'align-bottom', run: () => align(book, view, 'bottom') },
        { type: 'divider' },
        {
          label: 'Distribute Horizontally',
          disabled: chosen.length < 3,
          run: () => distribute(book, view, true),
        },
        {
          label: 'Distribute Vertically',
          disabled: chosen.length < 3,
          run: () => distribute(book, view, false),
        },
      ],
    },
    {
      label: 'Rotate',
      icon: 'insert:rotate',
      disabled: none,
      submenu: () => [
        {
          label: 'Rotate Right 90°',
          icon: 'insert:rotate-right',
          run: () => rotate(book, view, 90),
        },
        {
          label: 'Rotate Left 90°',
          icon: 'insert:rotate-left',
          run: () => rotate(book, view, -90),
        },
        {
          label: 'Flip Vertical',
          icon: 'insert:flip-vertical',
          run: () => flip(book, view, false),
        },
        {
          label: 'Flip Horizontal',
          icon: 'insert:flip-horizontal',
          run: () => flip(book, view, true),
        },
      ],
    },
    { type: 'divider' },
    {
      label: 'Selection Pane…',
      run: () => openSelectionPane(book, view),
    },
  ];
}

export function ArrangeButton({ book, view, text }: Env & { text?: boolean }) {
  useView(view, (s) => s.objects);
  return (
    <MenuButton
      label="Arrange"
      icon="insert:bring-to-front"
      text={text}
      menu={() => arrangeEntries({ book, view })}
    />
  );
}

function AltTextPane({ book, view }: Env) {
  useDeckVersion(book);
  const objects = useView(view, (s) => s.objects);
  const first = selectedObjects(book, view)[0];
  if (!first) return <p className="sl-pane-empty">No object is selected.</p>;
  return (
    <div className="sl-pane" key={objects.join(',')}>
      <label className="sl-pane-stack">
        <span>Description</span>
        <textarea
          className="sl-pane-text"
          aria-label="Alt text"
          defaultValue={first.description ?? ''}
          onBlur={(e) =>
            run(book, [
              {
                type: 'updateShape',
                shape: first.id,
                set: { altText: { description: e.currentTarget.value } },
              },
            ])
          }
        />
      </label>
    </div>
  );
}

export function openAltText(book: SlidesBook, view: SlidesView): void {
  openPane({
    id: 'slides-alt-text',
    title: 'Alt Text',
    render: () => <AltTextPane book={book} view={view} />,
  });
}

function SelectionPane({ book, view }: Env) {
  useDeckVersion(book);
  const slide = useView(view, (s) => s.slide);
  const chosen = useView(view, (s) => s.objects);
  if (!slide) return null;
  let shapes;
  try {
    shapes = book.deck.slide(slide).shapes;
  } catch {
    return null;
  }
  const front = shapes.toReversed();
  const setHidden = (ids: string[], hidden: boolean) =>
    run(
      book,
      ids.map((shape) => ({ type: 'updateShape', shape, set: { hidden } })),
    );
  return (
    <div className="sl-pane">
      <div className="sl-pane-buttons">
        <button
          type="button"
          className="x-btn-secondary"
          onClick={() =>
            setHidden(
              shapes.map((o) => o.id),
              false,
            )
          }
        >
          Show All
        </button>
        <button
          type="button"
          className="x-btn-secondary"
          onClick={() =>
            setHidden(
              shapes.map((o) => o.id),
              true,
            )
          }
        >
          Hide All
        </button>
      </div>
      <ul className="sl-selection-list" aria-label="Objects on this slide">
        {front.map((o) => (
          <li key={o.id} aria-selected={chosen.includes(o.id)} data-hidden={o.hidden || undefined}>
            <button
              type="button"
              className="sl-selection-name"
              onClick={(e) =>
                view.set({
                  objects: e.shiftKey || e.metaKey ? [...chosen, o.id] : [o.id],
                  focus: 'slide',
                })
              }
              onDoubleClick={() => {
                const name = window.prompt('Name', o.name);
                if (name?.trim())
                  run(book, [{ type: 'updateShape', shape: o.id, set: { name: name.trim() } }]);
              }}
            >
              {o.name}
            </button>
            <button
              type="button"
              className="sl-selection-eye"
              aria-label={o.hidden ? `Show ${o.name}` : `Hide ${o.name}`}
              onClick={() => setHidden([o.id], !o.hidden)}
            >
              <Icon icon={o.hidden ? 'canvas:eye-off' : 'canvas:eye'} />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function openSelectionPane(book: SlidesBook, view: SlidesView): void {
  openPane({
    id: 'slides-selection',
    title: 'Selection',
    render: () => <SelectionPane book={book} view={view} />,
  });
}

function SizeBox({ book, view, side }: Env & { side: 'width' | 'height' }) {
  useDeckVersion(book);
  const objects = useView(view, (s) => s.objects);
  const first = selectedObjects(book, view)[0];
  const label = side === 'width' ? 'Width' : 'Height';
  const value = first ? `${(first[side] / PX_PER_INCH).toFixed(2)}"` : '';
  return (
    <label className="sl-size-box">
      <span>{label}</span>
      <input
        key={`${objects.join(',')}:${value}`}
        aria-label={`Shape ${label}`}
        defaultValue={value}
        disabled={!first}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
        onBlur={(e) => {
          const inches = Number.parseFloat(e.currentTarget.value.replace(/["in\s]/g, ''));
          if (Number.isFinite(inches) && e.currentTarget.value !== value)
            resize(book, view, side, inches * PX_PER_INCH);
        }}
      />
    </label>
  );
}

export function ShapeTab({ book, view }: Env) {
  const objects = useView(view, (s) => s.objects);
  return (
    <RibbonTab label="Shape">
      <Group name="Insert Shapes">
        <MenuButton
          label="Change Shape"
          icon="insert:shapes"
          text
          disabled={!objects.length}
          menuClassName="sl-shapes-menu"
          menu={() =>
            shapeEntries((preset) =>
              run(
                book,
                objects.map((shape) => ({ type: 'changeShape', shape, geometry: preset })),
              ),
            )
          }
        />
        <Button
          label="Text Box"
          icon="insert:text-box"
          text
          onClick={() => view.set({ drawing: 'textBox', focus: 'slide' })}
        />
      </Group>
      <Group name="Shape Styles">
        <ShapeStylesGallery book={book} view={view} inline={2} />
        <ShapeFillButton book={book} view={view} />
        <ShapeOutlineButton book={book} view={view} />
      </Group>
      <Group name="Accessibility">
        <Button
          label="Alt Text"
          icon="picture:alt-text"
          text
          disabled={!objects.length}
          onClick={() => openAltText(book, view)}
        />
      </Group>
      <Group name="Arrange">
        <ArrangeButton book={book} view={view} text />
      </Group>
      <Group name="Size">
        <SizeBox book={book} view={view} side="width" />
        <SizeBox book={book} view={view} side="height" />
      </Group>
      <Group name="Format">
        <Button
          label="Format Pane"
          icon="layout:info"
          text
          onClick={() => openFormatShape(book, view)}
        />
      </Group>
    </RibbonTab>
  );
}

/** Home's Drawing group: Shapes, then the shape formatting it shares with the Shape tab. */
export function DrawingControls({ book, view }: Env) {
  return (
    <>
      <ShapeFillButton book={book} view={view} />
      <ShapeOutlineButton book={book} view={view} />
      <ArrangeButton book={book} view={view} />
      <ShapeStylesGallery book={book} view={view} inline={0} label="Quick Styles" />
    </>
  );
}
