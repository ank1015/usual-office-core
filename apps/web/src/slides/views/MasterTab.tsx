// The Slide Master ribbon tab (SLIDES-EDIT-013): Insert Slide Master · Insert Layout | Delete ·
// Rename · Preserve | Hide Background Graphics | Close Master View.
import { useState } from 'react';

import {
  Button,
  Group,
  RibbonDialog,
  RibbonField,
  RibbonTab,
} from '../../editor/ribbon/controls.tsx';
import { openDialog } from '../../editor/ribbon/hosts.tsx';
import { useDeckVersion } from '../hooks.ts';
import type { SlidesBook } from '../slidesBook.ts';
import { useSlidesEnv } from '../SlidesRibbon.tsx';
import { useView } from '../view.ts';
import {
  type Chosen,
  chosenOf,
  deleteChosen,
  deleteRefusal,
  insertLayout,
  insertMaster,
  rename,
  setBackgroundGraphics,
  setPreserve,
} from './master.ts';
import { showView } from './mode.ts';

export function SlideMasterTab() {
  const { book, view } = useSlidesEnv();
  useDeckVersion(book);
  const shown = useView(view, (s) => s.slide);
  const chosen = chosenOf(book, shown);
  const refusal = chosen ? deleteRefusal(book, chosen) : 'Nothing is chosen.';
  return (
    <RibbonTab label="Slide Master">
      <Group name="Edit Master">
        <Button
          label="Insert Slide Master"
          icon="slideviews:insert-master"
          text
          onClick={() => insertMaster(book, view)}
        />
        <Button
          label="Insert Layout"
          icon="slideviews:insert-layout"
          text
          disabled={!chosen}
          onClick={() => chosen && insertLayout(book, view, chosen)}
        />
      </Group>
      <Group name="Edit">
        <Button
          label="Delete"
          icon="slides:delete-slide"
          disabled={refusal !== undefined}
          tooltip={refusal ? `Delete: ${refusal}` : undefined}
          onClick={() => chosen && deleteChosen(book, view, chosen)}
        />
        <Button
          label="Rename"
          icon="slideviews:rename"
          disabled={!chosen}
          onClick={() =>
            chosen && openDialog((close) => <Rename book={book} chosen={chosen} close={close} />)
          }
        />
        <Button
          label="Preserve"
          icon="slideviews:preserve"
          disabled={!chosen}
          pressed={!!chosen?.master.preserve}
          onClick={() => chosen && setPreserve(book, chosen, !chosen.master.preserve)}
        />
      </Group>
      <Group name="Background">
        <Button
          label="Hide Background Graphics"
          icon="slideviews:hide-graphics"
          text
          disabled={!chosen?.layout}
          pressed={chosen?.layout ? !chosen.layout.showMasterShapes : false}
          onClick={() =>
            chosen?.layout && setBackgroundGraphics(book, chosen, chosen.layout.showMasterShapes)
          }
        />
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

function Rename({ book, chosen, close }: { book: SlidesBook; chosen: Chosen; close: () => void }) {
  const [name, setName] = useState(chosen.layout?.name ?? chosen.master.name);
  return (
    <RibbonDialog
      title={chosen.layout ? 'Rename Layout' : 'Rename Master'}
      close={close}
      action="Rename"
      disabled={!name.trim()}
      submit={() => {
        rename(book, chosen, name);
        close();
      }}
    >
      <RibbonField label={chosen.layout ? 'Layout name' : 'Master name'}>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
        />
      </RibbonField>
    </RibbonDialog>
  );
}
