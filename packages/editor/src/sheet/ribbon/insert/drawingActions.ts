import type { Drawing, DrawingContent, DrawingStyle, FormatPatch } from '@usual-office/core/sheets';

import type { Editor } from '../../editor.tsx';
import { anchorAt, type Box } from './geometry.ts';
import { objects, selectDrawing, selectDrawings } from './objectStore.ts';
import type { InScope } from '../../scope.ts';

export function drawingKind(content: DrawingContent) {
  switch (content.type) {
    case 'shape':
      return content.shape;
    case 'textBox':
      return 'Text Box';
    case 'ink':
      return 'Ink';
    case 'picture':
      return 'Picture';
  }
}

export function drawingName(drawing: Drawing, drawings: Drawing[]) {
  return (
    drawing.details?.name ??
    numberedName(drawing.content, drawings.findIndex((item) => item.id === drawing.id) + 1)
  );
}

function numberedName(content: DrawingContent, number: number) {
  const kind = content.type === 'textBox' ? 'TextBox' : drawingKind(content);
  return `${kind} ${number}`;
}

export function newDrawingName(content: DrawingContent, drawings: Drawing[]) {
  const names = new Set(drawings.map((drawing) => drawingName(drawing, drawings).toLowerCase()));
  let serial = drawings.length + 1;
  while (names.has(numberedName(content, serial).toLowerCase())) serial++;
  return numberedName(content, serial);
}

export function drawingGroupName(group: string, drawings: Drawing[]) {
  if (/^Group [1-9][0-9]*$/.test(group)) return group;
  const groups = [...new Set(drawings.flatMap((item) => item.details?.group ?? []))];
  const explicit = new Set(groups.filter((id) => /^Group [1-9][0-9]*$/.test(id)));
  let index = 1;
  for (const id of groups) {
    if (explicit.has(id)) continue;
    while (explicit.has(`Group ${index}`)) index++;
    if (id === group) return `Group ${index}`;
    index++;
  }
  return `Group ${index}`;
}

export function newDrawingGroup(drawings: Drawing[], reserved: Iterable<string> = []) {
  const names = new Set(reserved);
  for (const { details } of drawings) {
    if (details?.group !== undefined) names.add(drawingGroupName(details.group, drawings));
  }
  let index = 1;
  while (names.has(`Group ${index}`)) index++;
  return `Group ${index}`;
}

export function selectedDrawing(editor: Editor, id = objects(editor).drawing) {
  return id === undefined
    ? undefined
    : editor.workbook.drawings(editor.sheet).find((drawing) => drawing.id === id);
}

export function addDrawing(
  editor: Editor,
  content: DrawingContent,
  placement: Drawing['placement'],
  flips = {},
  select = true,
) {
  const drawings = editor.workbook.drawings(editor.sheet);
  const id = crypto.randomUUID();
  const drawing: Drawing = {
    id,
    content,
    placement,
    details: { name: newDrawingName(content, drawings) },
    ...flips,
  };
  if (editor.apply({ type: 'setDrawing', sheet: editor.sheet, drawing })) {
    if (select) selectDrawing(editor, id);
    return id;
  }
}

export function chooseDrawing(
  scope: InScope,
  drawings: Drawing[],
  drawing: Drawing,
  additive: boolean,
) {
  const group = drawing.details?.group;
  const unit =
    group === undefined
      ? [drawing.id]
      : drawings.filter((item) => item.details?.group === group).map((item) => item.id);
  if (!additive) {
    selectDrawings(scope, unit, drawing.id);
    return;
  }
  const selected = objects(scope).drawings;
  const ids = unit.every((id) => selected.includes(id))
    ? selected.filter((id) => !unit.includes(id))
    : [...new Set([...selected, ...unit])];
  selectDrawings(scope, ids, ids.includes(drawing.id) ? drawing.id : ids.at(-1));
}

export function applyDrawingFormat(editor: Editor, format: FormatPatch): boolean | undefined {
  if (selectedDrawing(editor) === undefined) return;
  const wanted = new Set(objects(editor).drawings);
  const ops = editor.workbook.drawings(editor.sheet).flatMap((drawing) => {
    if (
      !wanted.has(drawing.id) ||
      drawing.content.type === 'picture' ||
      drawing.content.type === 'ink'
    )
      return [];
    const style: DrawingStyle = { ...drawing.content.style };
    function change<K extends keyof DrawingStyle>(key: K, value: DrawingStyle[K] | null) {
      if (value === undefined) return;
      if (value === null) delete style[key];
      else style[key] = value;
    }
    change('font', format.fontFamily);
    change('fontSize', format.fontSize);
    change('textColor', format.textColor);
    change('fill', format.fillColor);
    change('bold', format.bold);
    change('italic', format.italic);
    change('underline', format.underline);
    change('strikethrough', format.strikethrough);
    if (JSON.stringify(style) === JSON.stringify(drawing.content.style ?? {})) return [];
    return [
      {
        type: 'setDrawing' as const,
        sheet: editor.sheet,
        drawing: {
          ...drawing,
          content: { ...drawing.content, style },
        },
      },
    ];
  });
  return ops.length > 0 && editor.apply(ops);
}

export function drawingPlacement(
  rows: Parameters<typeof anchorAt>[0],
  cols: Parameters<typeof anchorAt>[1],
  box: Box,
): Extract<Drawing['placement'], { type: 'overCells' }> {
  return {
    type: 'overCells',
    anchor: anchorAt(rows, cols, box.x, box.y),
    width: Math.max(1, Math.round(box.width)),
    height: Math.max(1, Math.round(box.height)),
  };
}
