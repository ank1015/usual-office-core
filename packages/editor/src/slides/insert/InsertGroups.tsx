// The Insert tab's controls as PowerPoint for the web has them (SLIDES-RIBBON-003, `103-insert-
// ribbon.png` and `112-` to `125-`): Table ⌄'s grid, Pictures ⌄, Icons, Chart ⌄, Link, New
// Comment, the header and footer ⌄ and Symbol ⌄. Cameo, Video, Audio, Stock Images and SmartArt
// are not these.
import { useState } from 'react';

import { Button, Group, MenuButton, openDialog } from '../../editor/ribbon/controls.tsx';
import { Icon } from '../../editor/ribbon/Icon.tsx';
import type { MenuEntry } from '../../editor/ribbon/menu.tsx';
import { CHART_GROUPS, insertChart } from '../charts/charts.ts';
import { newComment } from '../comments/Comments.tsx';
import type { SlidesBook } from '../slidesBook.ts';
import { notePointer } from '../SlidesRibbon.tsx';
import { insertTable } from '../tables/tables.ts';
import { type SlidesView, useView } from '../view.ts';
import { canLink, IconsDialog, openFooterPane, openLink, symbolEntries } from './dialogs.tsx';
import { choosePictures, insertPictureFiles } from './pictures.ts';
import { BuiltIn } from '../../extensions/BuiltIn.tsx';

type Env = { book: SlidesBook; view: SlidesView };

const COLUMNS = 10;
const ROWS = 8;

/** The grid under its heading, which names the size pointed at (`181-`). */
function TableGrid({ pick }: { pick: (columns: number, rows: number) => void }) {
  const [at, setAt] = useState<[number, number]>([0, 0]);
  return (
    <>
      <div className="x-menu-heading">{at[0] ? `${at[0]}x${at[1]} Table` : 'Insert Table'}</div>
      <div className="sl-table-grid" role="grid" aria-label="Insert Table">
        {Array.from({ length: ROWS }, (_, r) => (
          <div key={r} role="row">
            {Array.from({ length: COLUMNS }, (_cell, c) => (
              <button
                key={c}
                type="button"
                role="gridcell"
                aria-label={`${c + 1} x ${r + 1}`}
                data-on={c < at[0] && r < at[1] ? '' : undefined}
                onPointerEnter={() => setAt([c + 1, r + 1])}
                onFocus={() => setAt([c + 1, r + 1])}
                onClick={() => pick(c + 1, r + 1)}
              />
            ))}
          </div>
        ))}
      </div>
    </>
  );
}

/** Table ⌄: a grid of 10 × 8 cells under "Insert Table", and nothing else. */
export function TableButton({ book, view }: Env) {
  return (
    <MenuButton
      label="Table"
      icon="insert:table"
      text
      menu={(): MenuEntry[] => [
        {
          type: 'custom',
          label: 'Insert Table',
          render: (close) => (
            <TableGrid
              pick={(columns, rows) => {
                close();
                // What Insert adds is selected with its tab chosen, as a click on it would.
                notePointer();
                insertTable(book, view, columns, rows);
              }}
            />
          ),
        },
      ]}
    />
  );
}

export function PicturesButton({ book, view }: Env) {
  return (
    <MenuButton
      label="Pictures"
      icon="insert:pictures"
      text
      menu={() => [
        { type: 'heading', label: 'Insert Picture' },
        {
          label: 'This Device',
          run: () =>
            choosePictures((files) => {
              notePointer();
              void insertPictureFiles(book, view, files);
            }),
        },
      ]}
    />
  );
}

/** Icons and Chart ⌄, after Shapes. */
export function IconsAndChart({ book, view }: Env) {
  return (
    <>
      <Button
        label="Icons"
        icon="sinsert:icons"
        text
        onClick={() =>
          openDialog((close) => <IconsDialog book={book} view={view} close={close} />, view.editor)
        }
      />
      <MenuButton
        label="Chart"
        icon="sinsert:chart"
        text
        menuClassName="sl-chart-gallery"
        menu={() =>
          CHART_GROUPS.flatMap(({ name, kinds }): MenuEntry[] => [
            { type: 'heading', label: name },
            {
              type: 'custom',
              label: name,
              render: (close) => (
                <div className="sl-chart-tiles" role="group" aria-label={name}>
                  {kinds.map((k) => (
                    <button
                      key={k.label}
                      type="button"
                      aria-label={k.label}
                      data-tip={k.label}
                      onClick={() => {
                        close();
                        notePointer();
                        void insertChart(book, view, k.spec);
                      }}
                    >
                      <Icon icon={k.icon} size={32} />
                    </button>
                  ))}
                </div>
              ),
            },
          ])
        }
      />
    </>
  );
}

/** Link | New Comment | the header and footer ⌄ and Symbol ⌄, both icons only. */
export function InsertTail({ book, view }: Env) {
  const editing = useView(view, (s) => s.editing);
  useView(view, (s) => s.objects);
  return (
    <>
      <BuiltIn name="usual-office.links">
        <Group name="Links">
          <Button
            label="Link"
            icon="insert:link"
            text
            disabled={!canLink(book, view)}
            onClick={() => openLink(book, view)}
          />
        </Group>
      </BuiltIn>
      <BuiltIn name="usual-office.comments">
        <Group name="Comments">
          <Button
            label="New Comment"
            icon="insert:new-comment"
            text
            onClick={() => newComment(book, view)}
          />
        </Group>
      </BuiltIn>
      <Group name="Text">
        <MenuButton
          label="Header & Footer"
          icon="sinsert:header-footer"
          menu={() => [
            { label: 'Footer', run: () => openFooterPane(book, view) },
            { label: 'Slide Number', run: () => openFooterPane(book, view) },
          ]}
        />
        <MenuButton
          label="Symbol"
          icon="sinsert:symbols"
          disabled={!editing}
          menu={() => symbolEntries(book, view, openDialog)}
        />
      </Group>
    </>
  );
}
