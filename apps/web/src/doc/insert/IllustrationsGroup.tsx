import { ShapeCommands } from '../picture/Shapes.tsx';
import { Group, MenuButton } from '../../editor/ribbon/controls.tsx';
import { useDocView } from '../docState.ts';

export function IllustrationsGroup() {
  const pickPicture = useDocView((v) => v.pickPicture);
  return (
    <Group name="Illustrations">
      <MenuButton
        label="Pictures"
        icon="insert:pictures"
        text
        disabled={pickPicture === undefined}
        menu={() => [
          // Word's other places (OneDrive, Stock Images, Search on Web) need its online services.
          { type: 'heading', label: 'Insert Picture From' },
          {
            label: 'This Device',
            icon: 'insert:this-device',
            run: () => pickPicture?.(),
          },
        ]}
      />
      <ShapeCommands />
    </Group>
  );
}
