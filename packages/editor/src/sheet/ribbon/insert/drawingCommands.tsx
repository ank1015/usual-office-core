import type { Drawing, Op } from '@usual-office/core/sheets';
import type { Editor } from '../../editor.tsx';
import type { MenuEntry } from '../../../editor/ribbon/menu.tsx';
import { objects } from './objectStore.ts';
import { newDrawingGroup } from './drawingActions.ts';
import { type Arrange, arranged, arrangeOp, objectStack } from '../../objectOrder.ts';
import { DrawingAltText, DrawingCrop, DrawingRotation } from './DrawingDialogs.tsx';
import { openDialog } from '../hosts.tsx';

export function drawingCommands(
  editor: Editor,
  drawing: Drawing,
  drawings: Drawing[],
): MenuEntry[] {
  const { sheet, apply } = editor;
  const { content } = drawing;
  // Arranged among every object of the sheet, charts too.
  const stack = objectStack(editor.workbook.charts(sheet), drawings);
  const self = { kind: 'drawing' as const, id: drawing.id };
  const can = (how: Arrange) => arranged(stack, self, how) !== undefined;
  const chosen = () => drawings.filter((item) => objects(editor).drawings.includes(item.id));
  function set(next: Partial<Drawing>) {
    apply({ type: 'setDrawing', sheet, drawing: { ...drawing, ...next } });
  }
  function setGroup(group: string | undefined) {
    apply(
      chosen().map((item): Op => {
        const details = { ...item.details };
        if (group === undefined) delete details.group;
        else details.group = group;
        return { type: 'setDrawing', sheet, drawing: { ...item, details } };
      }),
    );
  }

  function arrange(how: Arrange) {
    const op = arrangeOp(sheet, stack, self, how);
    if (op) apply(op);
  }

  return [
    {
      label: 'Alt Text…',
      icon: 'layout:info',
      run: () => openDialog(editor, (close) => <DrawingAltText drawing={drawing} close={close} />),
    },
    ...(content.type === 'picture'
      ? ([
          {
            label: 'Crop',
            icon: 'picture:crop',
            run: () =>
              openDialog(editor, (close) => (
                <DrawingCrop
                  drawing={drawing}
                  close={close}
                  save={(crop) => set({ details: { ...drawing.details, crop } })}
                />
              )),
          },
          {
            label: 'Reset Picture',
            icon: 'picture:reset-picture',
            run: () => {
              const details = { ...drawing.details };
              delete details.crop;
              delete details.border;
              delete details.shadow;
              set({ rotation: 0, flipHorizontal: false, flipVertical: false, details });
            },
          },
        ] satisfies MenuEntry[])
      : []),
    ...(chosen().length > 1
      ? ([
          {
            label: 'Group',
            submenu: () => [
              { label: 'Group', run: () => setGroup(newDrawingGroup(drawings)) },
              {
                label: 'Ungroup',
                disabled: !chosen().some((item) => item.details?.group !== undefined),
                run: () => setGroup(undefined),
              },
            ],
          },
        ] satisfies MenuEntry[])
      : []),
    {
      label: 'Bring to Front',
      icon: 'insert:bring-to-front',
      disabled: !can('front'),
      run: () => arrange('front'),
      submenu: () => [
        {
          label: 'Bring to Front',
          icon: 'insert:bring-to-front',
          disabled: !can('front'),
          run: () => arrange('front'),
        },
        {
          label: 'Bring Forward',
          icon: 'insert:bring-forward',
          disabled: !can('forward'),
          run: () => arrange('forward'),
        },
      ],
    },
    {
      label: 'Send to Back',
      icon: 'insert:send-to-back',
      disabled: !can('back'),
      run: () => arrange('back'),
      submenu: () => [
        {
          label: 'Send to Back',
          icon: 'insert:send-to-back',
          disabled: !can('back'),
          run: () => arrange('back'),
        },
        {
          label: 'Send Backward',
          icon: 'insert:send-backward',
          disabled: !can('backward'),
          run: () => arrange('backward'),
        },
      ],
    },
    {
      label: 'Rotate',
      icon: 'insert:rotate',
      submenu: () => [
        {
          label: 'Rotate Right 90°',
          icon: 'insert:rotate-right',
          run: () => set({ rotation: ((drawing.rotation ?? 0) + 90) % 360 }),
        },
        {
          label: 'Rotate Left 90°',
          icon: 'insert:rotate-left',
          run: () => set({ rotation: ((drawing.rotation ?? 0) + 270) % 360 }),
        },
        {
          label: 'Flip Vertical',
          icon: 'insert:flip-vertical',
          run: () => set({ flipVertical: !drawing.flipVertical }),
        },
        {
          label: 'Flip Horizontal',
          icon: 'insert:flip-horizontal',
          run: () => set({ flipHorizontal: !drawing.flipHorizontal }),
        },
        {
          label: 'More Rotation Options…',
          run: () =>
            openDialog(editor, (close) => (
              <DrawingRotation
                rotation={drawing.rotation ?? 0}
                save={(rotation) => set({ rotation })}
                close={close}
              />
            )),
        },
      ],
    },
    {
      label: 'Lock Aspect Ratio',
      icon: 'insert:lock-aspect',
      checked: drawing.lockAspect === true,
      run: () => set({ lockAspect: drawing.lockAspect !== true }),
    },
  ];
}
