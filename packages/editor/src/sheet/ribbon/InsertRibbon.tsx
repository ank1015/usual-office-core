import { may, protectedSheet, selectionEditable } from '../protection/policy.ts';
// Insert, as Excel for the web's simplified ribbon has it (spec/reference/excel, 10, 11, 60–62):
// PivotTable · Table · Forms · Pictures · Shapes · Checkbox | the chart buttons (Column, Line,
// Scatter, Pie, Bar, Statistical, Combo) and ⌄ for every chart | Slicer · Link · New Comment ·
// Text Box.

import { insertComment } from '../comments/threads.ts';
import { useEditor } from '../editor.tsx';
import { closeParentheses } from '../formula/tokens.ts';
import { withTypedLink } from '../links/linkUrl.ts';
import { Button, Gallery, Group, MenuButton, RibbonTab } from '../../editor/ribbon/controls.tsx';
import { openCreateTable } from './insert/CreateTable.tsx';
import {
  CHART_SECTIONS,
  chartGalleryEntries,
  chartSectionEntries,
  shapesEntries,
  drawShape,
} from './insert/galleries.tsx';
import { openInsertLink } from './insert/InsertLink.tsx';
import { openInsertSlicers, slicerSource } from './insert/InsertSlicers.tsx';
import { insertDrawing, useObjects } from './insert/objectStore.ts';
import { pickPicture } from './insert/pictures.ts';
import { openCreatePivot } from './insert/pivot/CreatePivot.tsx';
import './insert/insert.css';
import { BuiltIn } from '../../extensions/BuiltIn.tsx';

/** The ribbon's chart buttons: the gallery's first seven sections. */
const RIBBON_CHARTS = CHART_SECTIONS.slice(0, 7);

export function InsertRibbon() {
  const editor = useEditor();
  // The selected PivotTable enables Slicer.
  useObjects();
  const slicerFor = slicerSource(editor);

  return (
    <RibbonTab>
      <Group name="Tables">
        <MenuButton
          label="PivotTable"
          disabled={!may(editor, 'usePivotTable')}
          icon="insert:pivot-table"
          text
          menu={() => [
            { type: 'heading', label: 'PivotTable' },
            {
              label: 'From Table/Range',
              icon: 'insert:from-range',
              run: () => openCreatePivot(editor),
            },
          ]}
        />
        <Button
          label="Table"
          disabled={protectedSheet(editor)}
          icon="insert:table"
          text
          onClick={() => openCreateTable(editor)}
        />
        {/* Forms are Microsoft's service: shown as Excel shows them, not available here. */}
        <MenuButton label="Forms" icon="insert:forms" text disabled menu={() => []} />
      </Group>
      <Group name="Illustrations">
        <MenuButton
          label="Pictures"
          disabled={!may(editor, 'editObjects')}
          icon="insert:pictures"
          text
          menu={() => [
            {
              label: 'Place in Cell',
              icon: 'insert:place-in-cell',
              submenu: [
                {
                  label: 'This Device...',
                  icon: 'insert:this-device',
                  run: () => pickPicture(editor, true),
                },
              ],
            },
            {
              label: 'Place over Cells',
              icon: 'insert:place-over-cells',
              submenu: [
                {
                  label: 'This Device...',
                  icon: 'insert:this-device',
                  run: () => pickPicture(editor, false),
                },
              ],
            },
          ]}
        />
        <Gallery
          label="Shapes"
          disabled={!may(editor, 'editObjects')}
          icon="insert:shapes"
          text
          menuClassName="insert-shapes-gallery"
          menu={() => shapesEntries((shape, draw) => drawShape(editor, shape, draw))}
        />
        <Button
          label="Checkbox"
          disabled={protectedSheet(editor)}
          icon="insert:checkbox"
          text
          onClick={() => {
            const session = editor.edit.get();
            const input = session === undefined ? undefined : closeParentheses(session.text);
            const ops =
              session === undefined || input === undefined || input === session.initial
                ? []
                : withTypedLink({ type: 'setCell', ...session.origin, input });
            ops.push({
              type: 'setCheckboxes',
              sheet: editor.sheet,
              ranges: editor.ranges,
              enabled: true,
            });
            if (!editor.apply(ops)) return;
            editor.edit.set(undefined);
            editor.focusGrid();
          }}
        />
      </Group>
      <Group name="Charts">
        <div className="insert-chart-buttons">
          {RIBBON_CHARTS.map((section) => (
            <Gallery
              key={section.name}
              label={section.name}
              disabled={!may(editor, 'editObjects')}
              icon={`insert:${section.types[0]?.icon ?? ''}`}
              chevron={false}
              text
              menuClassName="insert-chart-gallery"
              menu={() => chartSectionEntries(editor, section)}
            />
          ))}
          <Gallery
            label="Other Charts"
            icon="insert:chart-area"
            text
            disabled={!may(editor, 'editObjects')}
            menuClassName="insert-chart-gallery"
            menu={() => chartGalleryEntries(editor)}
          />
        </div>
      </Group>
      <Group name="Filters, Links and Comments">
        <Button
          label="Slicer"
          icon="insert:slicer"
          text
          disabled={!may(editor, 'editObjects') || slicerFor === undefined}
          onClick={() => openInsertSlicers(editor)}
        />
        <BuiltIn name="usual-office.links">
          <Button
            label="Link"
            disabled={!may(editor, 'insertHyperlinks') || !selectionEditable(editor)}
            icon="insert:link"
            text
            shortcut="mod+k"
            onClick={() => openInsertLink(editor)}
          />
        </BuiltIn>
        <BuiltIn name="usual-office.comments">
          <Button
            label="New Comment"
            disabled={!may(editor, 'editObjects')}
            icon="insert:new-comment"
            text
            onClick={() => insertComment(editor)}
          />
        </BuiltIn>
        <Button
          label="Text Box"
          disabled={!may(editor, 'editObjects')}
          icon="insert:text-box"
          text
          onClick={() => insertDrawing(editor, { kind: 'textBox' })}
        />
      </Group>
    </RibbonTab>
  );
}
