import { Button, Group } from '../../editor/ribbon/controls.tsx';
import { openDocLink } from './LinkDialog.tsx';

import { openBookmark } from './BookmarkDialog.tsx';

export function LinksGroup() {
  return (
    <Group name="Links">
      <Button label="Link" icon="insert:link" onClick={openDocLink} />
      <Button label="Bookmark" icon="parts:bookmark" onClick={openBookmark} />
    </Group>
  );
}
