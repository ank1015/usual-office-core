// The contextual Shape tab (SLIDES-RIBBON-009) and the drawing controls Home shares with it
// (SLIDES-RIBBON-002): Shape Styles, Shape Fill, Shape Outline, Arrange, Alt Text and size.
import type { ObjectView, ShapeStyleView } from '@usual-office/core/slides';
import { type CSSProperties, type ReactNode, useState } from 'react';

import {
  Button,
  Gallery,
  Group,
  Icon,
  MenuButton,
  RibbonTab,
  Tiles,
} from '../editor/ribbon/controls.tsx';
import { openPane } from '../editor/ribbon/hosts.tsx';
import type { MenuEntry } from '../editor/ribbon/menu.tsx';
import { run, selectedObjects } from './commands.ts';
import { openFormatShape } from './FormatPane.tsx';
import { colorMenu } from './menus.tsx';
import { useDeckVersion } from './hooks.ts';
import {
  align,
  alignsToSlide,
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
  setAlignToSlide,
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

/** The Shape Styles gallery's styles: the same for every deck, read once. */
let shapeStyles: ShapeStyleView[] | undefined;
function shapeStylesOf(book: SlidesBook): ShapeStyleView[] {
  if (!shapeStyles) {
    try {
      shapeStyles = book.deck.shapeStyles();
    } catch {
      return [];
    }
  }
  return shapeStyles;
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
  text = true,
}: Env & { inline: number; label?: string; text?: boolean }) {
  useDeckVersion(book);
  useView(view, (s) => s.objects);
  const styles = shapeStylesOf(book);
  const off = !shapeLike(book, view).length;
  if (!inline)
    return (
      <Gallery
        label={label}
        icon="cell-styles"
        text={text}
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

const WEIGHTS: [string, number][] = [
  ['½ pt', 0.5],
  ['1 pt', 1],
  ['2¼ pt', 2.25],
  ['4½ pt', 4.5],
];
const DASHES: [string, string][] = [
  ['solid', 'Solid'],
  ['sysDot', 'Round Dot'],
  ['dash', 'Dash'],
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
  // The fill as drawn, read when the menu opens.
  const value = () => {
    const look = drawnLook(book, slide, objects[0]);
    return look?.fill?.type === 'solid' ? look.fill.color.slice(0, 7) : undefined;
  };
  return (
    <MenuButton
      label="Shape Fill"
      icon="fill-color"
      disabled={!objects.length}
      menuRole="dialog"
      menuClassName="x-color-menu"
      menu={() =>
        colorMenu({
          value: value(),
          none: 'No Fill',
          more: 'More Shape Fill Colors...',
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
  const lines = selectedObjects(book, view).some(
    (o) => o.kind === 'connector' || o.geometry === 'line',
  );
  // The line as drawn, read when the menu opens.
  const value = () => {
    const look = drawnLook(book, slide, objects[0]);
    return look?.line?.paint.type === 'solid' ? look.line.paint.color.slice(0, 7) : undefined;
  };
  return (
    <MenuButton
      label="Shape Outline"
      icon="border-color"
      disabled={!objects.length}
      menuRole="dialog"
      menuClassName="x-color-menu"
      menu={() => [
        ...colorMenu({
          value: value(),
          none: 'No Outline',
          more: 'More Shape Outline Colors...',
          theme: themeSwatches(book),
          onPick: (color) => setLineColor(book, view, color),
        }),
        { type: 'divider' },
        {
          label: 'Weight',
          icon: 'border-weight',
          submenu: () =>
            WEIGHTS.map(([label, pt]) => ({
              label,
              run: () => setLine(book, view, { width: pt }),
            })),
        },
        {
          label: 'Dashes',
          icon: 'border-style',
          submenu: () =>
            DASHES.map(([dash, label]) => ({ label, run: () => setLine(book, view, { dash }) })),
        },
        {
          label: 'Arrows',
          disabled: !lines,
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
      shortcut: 'mod+shift+f',
      icon: 'insert:bring-to-front',
      disabled: none,
      run: () => restack(book, view, 'front'),
    },
    {
      label: 'Send to Back',
      shortcut: 'mod+shift+alt+[',
      icon: 'insert:send-to-back',
      disabled: none,
      run: () => restack(book, view, 'back'),
    },
    {
      label: 'Bring Forward',
      shortcut: 'mod+shift+alt+f',
      icon: 'insert:bring-forward',
      disabled: none,
      run: () => restack(book, view, 'forward'),
    },
    {
      label: 'Send Backward',
      shortcut: 'mod+shift+alt+b',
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
        { type: 'divider' },
        {
          label: 'Align to Slide',
          checked: alignsToSlide(chosen.length),
          run: () => setAlignToSlide(true),
        },
        {
          label: 'Align Selected Objects',
          checked: !alignsToSlide(chosen.length),
          disabled: chosen.length < 2,
          run: () => setAlignToSlide(false),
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
        { type: 'divider' },
        { label: 'More Rotation Options...', run: () => openFormatShape(book, view) },
      ],
    },
    { type: 'divider' },
    {
      label: 'Selection Pane',
      icon: 'doc:select',
      shortcut: 'mod+F10',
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
  const set = (altText: Record<string, unknown>) =>
    run(book, [{ type: 'updateShape', shape: first.id, set: { altText } }]);
  return (
    <div className="sl-pane sl-alt-text" key={objects.join(',')}>
      <p>
        How would you describe this object and its context to someone who is blind or low vision?
        <br />- The subject(s) in detail
        <br />- The setting
        <br />- The actions or interactions
        <br />- Other relevant information
      </p>
      <p className="sl-alt-text-hint">(1-2 sentences recommended)</p>
      <textarea
        className="sl-pane-text"
        aria-label="Alt text"
        disabled={first.decorative}
        defaultValue={first.description ?? ''}
        onBlur={(e) => {
          if (e.currentTarget.value !== (first.description ?? ''))
            set({ description: e.currentTarget.value });
        }}
      />
      <label className="sl-pane-check">
        <input
          type="checkbox"
          checked={first.decorative}
          onChange={(e) => set({ decorative: e.currentTarget.checked })}
        />
        Mark as decorative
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

/** A row of the Selection Pane: its name (renamed in place), its eye, and its children. */
function SelectionRow({
  book,
  view,
  object,
  depth,
  chosen,
}: Env & { object: ObjectView; depth: number; chosen: readonly string[] }) {
  const [open, setOpen] = useState(true);
  const [renaming, setRenaming] = useState(false);
  const parent = object.kind === 'group' && object.children.length > 0;
  const hide = (hidden: boolean) =>
    run(book, [{ type: 'updateShape', shape: object.id, set: { hidden } }]);
  return (
    <>
      <li
        aria-selected={chosen.includes(object.id)}
        data-hidden={object.hidden || undefined}
        style={{ paddingLeft: depth * 14 }}
      >
        {parent ? (
          <button
            type="button"
            className="sl-selection-twist"
            aria-label={open ? `Collapse ${object.name}` : `Expand ${object.name}`}
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            <Icon icon={open ? 'chevron-down' : 'chevron-right'} />
          </button>
        ) : (
          <span className="sl-selection-twist" />
        )}
        {renaming ? (
          <input
            className="sl-selection-rename"
            aria-label="Name"
            defaultValue={object.name}
            // oxlint-disable-next-line jsx-a11y/no-autofocus -- renaming starts in the field
            autoFocus
            onFocus={(e) => e.currentTarget.select()}
            onBlur={(e) => {
              const name = e.currentTarget.value.trim();
              setRenaming(false);
              if (name && name !== object.name)
                run(book, [{ type: 'updateShape', shape: object.id, set: { name } }]);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape') {
                e.currentTarget.value = object.name;
                e.currentTarget.blur();
              }
            }}
          />
        ) : (
          <button
            type="button"
            className="sl-selection-name"
            onClick={(e) =>
              view.set({
                objects:
                  e.shiftKey || e.metaKey || e.ctrlKey ? [...chosen, object.id] : [object.id],
                focus: 'slide',
              })
            }
            onDoubleClick={() => setRenaming(true)}
          >
            {object.name}
          </button>
        )}
        <button
          type="button"
          className="sl-selection-eye"
          aria-label={object.hidden ? `Show ${object.name}` : `Hide ${object.name}`}
          onClick={() => hide(!object.hidden)}
        >
          <Icon icon={object.hidden ? 'canvas:eye-off' : 'canvas:eye'} />
        </button>
      </li>
      {parent &&
        open &&
        object.children
          .toReversed()
          .map((c) => (
            <SelectionRow
              key={c.id}
              book={book}
              view={view}
              object={c}
              depth={depth + 1}
              chosen={chosen}
            />
          ))}
    </>
  );
}

function SelectionPane({ book, view }: Env) {
  useDeckVersion(book);
  const slide = useView(view, (s) => s.slide);
  const chosen = useView(view, (s) => s.objects);
  if (!slide) return null;
  let shapes: ObjectView[];
  try {
    shapes = book.deck.slide(slide).shapes;
  } catch {
    return null;
  }
  const every = (list: readonly ObjectView[]): string[] =>
    list.flatMap((o) => [o.id, ...every(o.children)]);
  const setHidden = (hidden: boolean) =>
    run(
      book,
      every(shapes).map((shape) => ({ type: 'updateShape', shape, set: { hidden } })),
    );
  return (
    <div className="sl-pane">
      <div className="sl-selection-bar">
        <button type="button" className="x-btn-secondary" onClick={() => setHidden(false)}>
          Show All
        </button>
        <button type="button" className="x-btn-secondary" onClick={() => setHidden(true)}>
          Hide All
        </button>
        <span className="sl-selection-order">
          <button
            type="button"
            className="x-btn-secondary"
            aria-label="Bring Forward"
            data-tip="Bring Forward"
            disabled={!chosen.length}
            onClick={() => restack(book, view, 'forward')}
          >
            <Icon icon="chevron-up" />
          </button>
          <button
            type="button"
            className="x-btn-secondary"
            aria-label="Send Backward"
            data-tip="Send Backward"
            disabled={!chosen.length}
            onClick={() => restack(book, view, 'backward')}
          >
            <Icon icon="chevron-down" />
          </button>
        </span>
      </div>
      <ul className="sl-selection-list" aria-label="Objects on this slide">
        {shapes.toReversed().map((o) => (
          <SelectionRow key={o.id} book={book} view={view} object={o} depth={0} chosen={chosen} />
        ))}
      </ul>
    </div>
  );
}

export function openSelectionPane(book: SlidesBook, view: SlidesView): void {
  openPane({
    id: 'slides-selection',
    title: 'Selection Pane',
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
            shapeEntries(
              (preset) =>
                run(
                  book,
                  objects.map((shape) => ({ type: 'changeShape', shape, geometry: preset })),
                ),
              { change: true },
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
    </RibbonTab>
  );
}

/** Home's Drawing group: Shapes, then the shape formatting it shares with the Shape tab. */
export function DrawingControls({ book, view }: Env) {
  return (
    <>
      <ShapeFillButton book={book} view={view} />
      <ShapeOutlineButton book={book} view={view} />
      <ShapeStylesGallery book={book} view={view} inline={0} label="Quick Styles" />
      <ArrangeButton book={book} view={view} />
    </>
  );
}
