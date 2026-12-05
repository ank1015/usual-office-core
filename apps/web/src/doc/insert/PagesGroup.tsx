import { useEditor } from '../../sheet/editor.tsx';
import { Button, Group } from '../../sheet/ribbon/controls.tsx';
import { insertPageBreak } from '../pageBreak.ts';

export function PagesGroup() {
  const editor = useEditor();
  return (
    <Group name="Pages">
      <Button
        label="Page Break"
        icon="doc:page-break"
        text
        shortcut="mod+enter"
        onClick={() => insertPageBreak(editor)}
      />
    </Group>
  );
}
