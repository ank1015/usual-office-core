import type { Drawing, DrawingStyle } from '@usual-office/core/sheets';
import { useEffect } from 'react';
import { Field, Row } from '../chart/controls.tsx';
import { useEditor, type Editor } from '../editor.tsx';
import { Button, Group, MenuButton, RibbonTab, Tiles } from '../../editor/ribbon/controls.tsx';
import { shapesEntries } from './insert/galleries.tsx';
import { drawingCommands } from './insert/drawingCommands.tsx';
import { useObjects } from './insert/objectStore.ts';
import { entriesOf, type MenuEntry } from '../../editor/ribbon/menu.tsx';
import { SHAPE_FILL, SHAPE_STROKE } from './insert/ShapeSvg.tsx';
import { closePane, openPane } from './hosts.tsx';

const colors = [
  '#000000',
  '#4472c4',
  '#ed7d31',
  '#a5a5a5',
  '#ffc000',
  '#5b9bd5',
  '#70ad47',
  '#ffffff',
];
function update(editor: Editor, drawing: Drawing, patch: Partial<Drawing>) {
  return editor.apply({
    type: 'setDrawing',
    sheet: editor.sheet,
    drawing: { ...drawing, ...patch },
  });
}
function changeStyle(editor: Editor, drawing: Drawing, patch: Partial<DrawingStyle>) {
  const content = drawing.content;
  if (content.type === 'shape' || content.type === 'textBox')
    update(editor, drawing, { content: { ...content, style: { ...content.style, ...patch } } });
}
function useDrawing() {
  const editor = useEditor();
  const { drawing: id } = useObjects();
  const drawings = editor.workbook.drawings(editor.sheet);
  return { editor, drawings, drawing: drawings.find((d) => d.id === id) };
}
function DrawingPane({ picture }: { picture: boolean }) {
  const { editor, drawing } = useDrawing();
  const matches =
    drawing && drawing.content.type !== 'ink' && (drawing.content.type === 'picture') === picture;
  useEffect(() => {
    if (!matches) closePane(editor.scope);
  }, [matches, editor.scope]);
  if (
    !drawing ||
    drawing.content.type === 'ink' ||
    !matches ||
    drawing.placement.type !== 'overCells'
  )
    return null;
  const placement = drawing.placement;
  const resize = (key: 'width' | 'height', text: string) => {
    const value = Math.round(Number(text));
    if (value < 1 || !Number.isFinite(value)) return;
    const other = key === 'width' ? 'height' : 'width';
    update(editor, drawing, {
      placement: {
        ...placement,
        [key]: value,
        ...(drawing.lockAspect
          ? { [other]: Math.max(1, Math.round((placement[other] * value) / placement[key])) }
          : {}),
      },
    });
  };
  return (
    <div className="object-format-pane">
      <h3>Size &amp; Properties</h3>
      {(['width', 'height'] as const).map((key) => {
        const label = key === 'width' ? 'Width' : 'Height';
        return (
          <Row key={key} label={label}>
            <Field label={label} value={String(placement[key])} onCommit={(v) => resize(key, v)} />
          </Row>
        );
      })}
      <label>
        <input
          type="checkbox"
          checked={drawing.lockAspect ?? false}
          onChange={(e) => update(editor, drawing, { lockAspect: e.target.checked })}
        />
        Lock aspect ratio
      </label>
      <Row label="Rotation">
        <Field
          label="Rotation"
          value={String(drawing.rotation ?? 0)}
          onCommit={(v) => {
            if (v.trim() && Number.isFinite(Number(v)))
              update(editor, drawing, { rotation: Number(v) });
          }}
        />
      </Row>
      <h3>{picture ? 'Picture Border' : 'Fill & Line'}</h3>
      {drawing.content.type !== 'picture' && (
        <label>
          Fill
          <input
            type="color"
            value={drawing.content.style?.fill ?? SHAPE_FILL}
            onChange={(e) => changeStyle(editor, drawing, { fill: e.target.value })}
          />
        </label>
      )}
      <label>
        {picture ? 'Border' : 'Outline'}
        <input
          type="color"
          value={
            drawing.content.type === 'picture'
              ? (drawing.details?.border ?? '#000000')
              : (drawing.content.style?.stroke ?? SHAPE_STROKE)
          }
          onChange={(e) =>
            picture
              ? update(editor, drawing, { details: { ...drawing.details, border: e.target.value } })
              : changeStyle(editor, drawing, { stroke: e.target.value })
          }
        />
      </label>
      <h3>Effects</h3>
      <label>
        <input
          type="checkbox"
          checked={drawing.details?.shadow ?? false}
          onChange={(e) =>
            update(editor, drawing, { details: { ...drawing.details, shadow: e.target.checked } })
          }
        />
        Shadow
      </label>
    </div>
  );
}
export function DrawingFormatRibbon() {
  const { editor, drawing, drawings } = useDrawing();
  if (!drawing || drawing.content.type === 'ink') return null;
  const { content } = drawing;
  const picture = content.type === 'picture';
  const kind = picture ? 'Picture' : 'Shape';
  const commands = drawingCommands(editor, drawing, drawings);
  const control = (key: string, label = key) => {
    const item = commands.find((entry) => 'label' in entry && entry.label === key);
    if (!item || item.type !== undefined) return null;
    return item.submenu ? (
      <MenuButton
        key={key}
        label={label}
        icon={item.icon}
        text
        disabled={item.disabled}
        menu={() => entriesOf(item.submenu ?? [])}
      />
    ) : (
      <Button
        key={key}
        label={label}
        icon={item.icon}
        text
        disabled={item.disabled}
        onClick={() => item.run?.()}
      />
    );
  };
  const palette = (name: string, pick: (color: string) => void): MenuEntry[] => [
    {
      type: 'custom',
      label: name,
      render: () => (
        <Tiles
          label={name}
          items={colors}
          columns={8}
          name={(c) => c}
          render={(c) => <span className="object-format-swatch" style={{ background: c }} />}
          onPick={pick}
        />
      ),
    },
  ];
  const details = (patch: Partial<Drawing['details']>) =>
    update(editor, drawing, { details: { ...drawing.details, ...patch } });
  const open = () =>
    openPane(editor, {
      id: 'drawing-format',
      title: 'Format ' + kind,
      render: () => <DrawingPane picture={picture} />,
    });
  function chooseStyle(c: string) {
    if (!drawing) return;
    if (picture) details({ border: c, shadow: true });
    else
      changeStyle(editor, drawing, {
        fill: c,
        stroke: c,
        textColor: c === '#ffffff' ? '#000000' : '#ffffff',
      });
  }
  return (
    <RibbonTab label={kind + ' Format tools'}>
      {!picture && (
        <Group name="Edit Shapes">
          <MenuButton
            label="Change Shape"
            icon="insert:shapes"
            text
            menu={() =>
              shapesEntries((shape) => {
                if (shape === 'Text Box')
                  update(editor, drawing, {
                    content: {
                      type: 'textBox',
                      text: content.text ?? '',
                      ...(content.style ? { style: content.style } : {}),
                    },
                  });
                else update(editor, drawing, { content: { ...content, type: 'shape', shape } });
              })
            }
          />
        </Group>
      )}
      <Group name={kind + ' Styles'}>
        <div className="table-design-strip">
          {colors.slice(0, 7).map((c, i) => (
            <button
              key={c}
              type="button"
              aria-label={kind + ' Style ' + (i + 1)}
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => chooseStyle(c)}
            >
              <span
                className="drawing-style-preview"
                style={{
                  background: picture ? '#fff' : c,
                  borderColor: c,
                  color: picture ? c : '#fff',
                }}
              >
                {picture ? '▧' : 'Abc'}
              </span>
            </button>
          ))}
        </div>
        <MenuButton
          label={kind + ' Styles'}
          icon={picture ? 'insert:pictures' : 'insert:shapes'}
          menu={() => palette(kind + ' Styles', chooseStyle)}
        />
        {!picture && (
          <MenuButton
            label="Fill"
            icon="fill-color"
            text
            menu={() => palette('Fill', (c) => changeStyle(editor, drawing, { fill: c }))}
          />
        )}
        <MenuButton
          label={picture ? 'Picture Border' : 'Outline'}
          icon="border-color"
          text
          menu={() =>
            palette('Colors', (c) =>
              picture ? details({ border: c }) : changeStyle(editor, drawing, { stroke: c }),
            )
          }
        />
        <MenuButton
          label={kind + ' Effects'}
          icon="insert:shapes"
          menu={() => [
            {
              label: 'No Shadow',
              checked: !drawing.details?.shadow,
              run: () => details({ shadow: false }),
            },
            {
              label: 'Outer Shadow',
              checked: !!drawing.details?.shadow,
              run: () => details({ shadow: true }),
            },
          ]}
        />
      </Group>
      <Group name="Accessibility">{control('Alt Text…', 'Alt Text')}</Group>
      <Group name="Arrange">
        {control('Bring to Front', 'Bring Forward')}
        {control('Send to Back', 'Send Backward')}
        {control('Group')}
        {control('Rotate')}
      </Group>
      <Group name="Size">
        {picture && control('Crop')}
        {picture && control('Reset Picture')}
        <Button label="Format Pane" text icon="layout:info" onClick={open} />
      </Group>
    </RibbonTab>
  );
}
