// Insert › Links, as Word's: Link (its ⌄ has Insert Link and, in this editor, Linked Content,
// live links to other files), Table of Contents, and Bookmarks (New Bookmark; All Bookmarks,
// listed in the Navigation pane). Word's Recent Links lists its online files, so is left out.

import { openLinkedContent } from '../../dataLinks/dialogs.tsx';
import { Button, Group, MenuButton, SplitButton } from '../../editor/ribbon/controls.tsx';
import { useDocView } from '../docState.ts';
import { useFinding } from '../findState.ts';
import { openBookmark } from './BookmarkDialog.tsx';
import { openDocLink } from './LinkDialog.tsx';

export function LinksGroup() {
  const finding = useFinding();
  const parts = useDocView((v) => v.parts);
  const inBody = useDocView((v) => v.body?.has(v.selection?.focus.paragraph ?? '') === true);
  return (
    <Group name="Links">
      <SplitButton
        label="Link"
        icon="insert:link"
        text
        onClick={openDocLink}
        menu={() => [
          {
            label: 'Insert Link',
            icon: 'insert:link',
            shortcut: 'mod+k',
            run: openDocLink,
          },
          { label: 'Linked Content…', icon: 'file:link', run: () => openLinkedContent() },
        ]}
      />
      <Button
        label="Table of Contents"
        icon="parts:contents"
        text
        disabled={!inBody}
        onClick={() => parts?.contents(false)}
      />
      <MenuButton
        label="Bookmarks"
        icon="parts:bookmark"
        text
        menu={() => [
          { label: 'New Bookmark', icon: 'parts:new-bookmark', run: openBookmark },
          { label: 'All Bookmarks', icon: 'parts:bookmarks', run: finding.showBookmarks },
        ]}
      />
    </Group>
  );
}
