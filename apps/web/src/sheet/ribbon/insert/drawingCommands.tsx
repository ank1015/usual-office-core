import type { Drawing, Op } from '@usual-office/core/sheets';
import type { Editor } from '../../editor.tsx';
import type { MenuEntry } from '../menu.tsx';
import { openDialog } from '../hosts.tsx';
import { objects } from './objectStore.ts';
import { newDrawingGroup } from './drawingActions.ts';
import { DrawingAltText, DrawingCrop, DrawingRotation } from './DrawingDialogs.tsx';

export function drawingCommands(
  editor: Editor,
  drawing: Drawing,
  drawings: Drawing[],
): MenuEntry[] {
  const { sheet, apply } = editor;
  const { content } = drawing;
  const index = drawings.findIndex((item) => item.id === drawing.id);
  const count = drawings.length;
  const chosen = () => drawings.filter((item) => objects().drawings.includes(item.id));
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

  function reorder(to: number) {
    if (to !== index) apply({ type: 'reorderDrawing', sheet, id: drawing.id, to });
  }

  return [
    {
      label: 'Alt Text…',
      icon: 'layout:info',
      run: () => openDialog((close) => <DrawingAltText drawing={drawing} close={close} />),
    },
    ...(content.type === 'picture'
      ? ([
          {
            label: 'Crop',
            run: () =>
              openDialog((close) => (
                <DrawingCrop
                  drawing={drawing}
                  close={close}
                  save={(crop) => set({ details: { ...drawing.details, crop } })}
                />
              )),
          },
          {
            label: 'Reset Picture',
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
      disabled: index === count - 1,
      run: () => reorder(count - 1),
      submenu: () => [
        {
          label: 'Bring to Front',
          icon: 'insert:bring-to-front',
          disabled: index === count - 1,
          run: () => reorder(count - 1),
        },
        {
          label: 'Bring Forward',
          icon: 'insert:bring-forward',
          disabled: index === count - 1,
          run: () => reorder(index + 1),
        },
      ],
    },
    {
      label: 'Send to Back',
      icon: 'insert:send-to-back',
      disabled: index === 0,
      run: () => reorder(0),
      submenu: () => [
        {
          label: 'Send to Back',
          icon: 'insert:send-to-back',
          disabled: index === 0,
          run: () => reorder(0),
        },
        {
          label: 'Send Backward',
          icon: 'insert:send-backward',
          disabled: index === 0,
          run: () => reorder(index - 1),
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
            openDialog((close) => (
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
