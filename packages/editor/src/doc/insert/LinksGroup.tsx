// Insert › Links, as Word's: Link (its ⌄ has Insert Link and, in this editor, Linked Content,
// live links to other files), Table of Contents, and Bookmarks (New Bookmark; All Bookmarks,
// listed in the Navigation pane). Word's Recent Links lists its online files, so is left out.

import { openLinkedContent } from '../../dataLinks/dialogs.tsx';
import { Button, Group, MenuButton, SplitButton } from '../../editor/ribbon/controls.tsx';
import { useDocView } from '../docState.ts';
import { useFinding } from '../findState.ts';
import { openBookmark } from './BookmarkDialog.tsx';
import { openDocLink } from './LinkDialog.tsx';
import { useBuiltIn } from '../../extensions/registry.ts';

export function LinksGroup() {
  const finding = useFinding();
  const links = useBuiltIn('usual-office.links');
  const parts = useDocView((v) => v.parts);
  const inBody = useDocView((v) => v.body?.has(v.selection?.focus.paragraph ?? '') === true);
  return (
    <Group name="Links">
      {links ? (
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
      ) : (
        // Link is the built-in links' (extensions/builtIns.ts); links to data stay.
        <Button label="Linked Content…" icon="file:link" text onClick={() => openLinkedContent()} />
      )}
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
