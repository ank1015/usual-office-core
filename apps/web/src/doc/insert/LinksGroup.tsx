import { Button, Group, openDialog } from '../../editor/ribbon/controls.tsx';
import { openDocLink } from './LinkDialog.tsx';

import { BookmarkDialog } from './BookmarkDialog.tsx';

export function LinksGroup() {
  return (
    <Group name="Links">
      <Button label="Link" icon="insert:link" shortcut="mod+k" onClick={openDocLink} />
      <Button
        label="Bookmark"
        icon="parts:bookmark"
        onClick={() => openDialog((close) => <BookmarkDialog close={close} />)}
      />
    </Group>
  );
}
