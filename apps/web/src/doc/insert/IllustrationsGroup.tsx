import { ShapeCommands } from '../picture/Shapes.tsx';
import { Group, MenuButton } from '../../editor/ribbon/controls.tsx';
import { useDocView } from '../docState.ts';

export function IllustrationsGroup() {
  const { pickPicture } = useDocView();
  return (
    <Group name="Illustrations">
      <MenuButton
        label="Pictures"
        icon="insert:pictures"
        text
        disabled={pickPicture === undefined}
        menu={() => [
          {
            label: 'This Device…',
            icon: 'insert:this-device',
            run: () => pickPicture?.(),
          },
        ]}
      />
      <ShapeCommands />
    </Group>
  );
}
