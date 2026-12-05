import { useEditor } from '../../editor/editor.tsx';
import { Button, Group } from '../../editor/ribbon/controls.tsx';
import { useDocView } from '../docState.ts';
import { canInsertBreak, insertPageBreak } from '../pageBreak.ts';

export function PagesGroup() {
  const editor = useEditor();
  const { index, selection, mode } = useDocView();
  return (
    <Group name="Pages">
      <Button
        label="Page Break"
        icon="doc:page-break"
        text
        disabled={mode === 'Viewing' || !canInsertBreak(index, selection)}
        shortcut="mod+enter"
        onClick={() => insertPageBreak(editor)}
      />
    </Group>
  );
}
