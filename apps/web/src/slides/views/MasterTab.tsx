// The Slide Master ribbon tab (SLIDES-EDIT-013), as PowerPoint for the web's: Insert Placeholder ⌄
// (Content, Text) | Background ⌄ | Close Master View. Insert Placeholder is for a layout, so it
// is off while the master is shown; Background is off, as the web has it there.
import { Button, Group, MenuButton, RibbonTab } from '../../editor/ribbon/controls.tsx';
import { useDeckVersion } from '../hooks.ts';
import { useSlidesEnv } from '../SlidesRibbon.tsx';
import { useView } from '../view.ts';
import { chosenOf, insertPlaceholder } from './master.ts';
import { showView } from './mode.ts';

export function SlideMasterTab() {
  const { book, view } = useSlidesEnv();
  useDeckVersion(book);
  const shown = useView(view, (s) => s.slide);
  const layout = chosenOf(book, shown)?.layout?.id;
  return (
    <RibbonTab label="Slide Master">
      <Group name="Master Layout">
        <MenuButton
          label="Insert Placeholder"
          icon="slideviews:insert-placeholder"
          text
          disabled={!layout}
          menu={() =>
            layout
              ? [
                  {
                    label: 'Content',
                    icon: 'slideviews:content-placeholder',
                    run: () => insertPlaceholder(book, view, layout, 'content'),
                  },
                  {
                    label: 'Text',
                    icon: 'doc:bullets',
                    run: () => insertPlaceholder(book, view, layout, 'text'),
                  },
                ]
              : []
          }
        />
      </Group>
      <Group name="Background">
        <MenuButton label="Background" icon="fill-color" text disabled menu={() => []} />
      </Group>
      <Group name="Close">
        <Button
          label="Close Master View"
          icon="slideviews:close-master"
          text
          onClick={() => showView(book, view, 'normal')}
        />
      </Group>
    </RibbonTab>
  );
}
