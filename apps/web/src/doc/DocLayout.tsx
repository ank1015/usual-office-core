import './doc-layout.css';

import { useEditor } from '../editor/editor.tsx';
import { Button, Group, MenuButton, RibbonTab } from '../editor/ribbon/controls.tsx';
import { openDialog } from '../editor/ribbon/hosts.tsx';
import { ColumnsMenu } from './DocColumns.tsx';
import { CustomMargins, PageBorders, PaperSize } from './DocLayoutDialogs.tsx';
import { LineNumbersMenu } from './LineNumbersMenu.tsx';
import { LayoutParagraph } from './DocLayoutParagraph.tsx';
import { docView, useDocView } from './docState.ts';
import { wordColorEntries } from './menus.tsx';
import { canInsertBreak, insertPageBreak } from './pageBreak.ts';
import {
  changesPage,
  type LayoutPageChanges,
  MARGIN_PRESETS,
  orientPaper,
  PAPER_PRESETS,
  sameMargins,
  samePaper,
} from './pageSetup.ts';
import { sectionsOf, sectionOf, breakNames } from './sections.ts';
import type { SectionStart, DocPage } from '@usual-office/core';
import { LETTER } from './pages.ts';

const sectionDescriptions: Record<SectionStart, string> = {
  nextPage: 'Start a new section on the next page.',
  continuous: 'Start a new section on the same page.',
  evenPage: 'Start a new section on the next even-numbered page.',
  oddPage: 'Start a new section on the next odd-numbered page.',
};
export function DocLayout() {
  const editor = useEditor();
  const { documentId, apply, focusEditor } = editor;
  const view = useDocView();
  const current = view.documentId === documentId ? view.index : undefined;
  const section =
    current &&
    (view.parts?.context(undefined, undefined, view.body)?.section ??
      sectionsOf(current.doc)[sectionOf(current.doc, view.selection?.focus.paragraph)]);
  const page = section?.page ?? LETTER;
  const disabled = current === undefined;
  const landscape = page.width > page.height;
  function setPage(settings: LayoutPageChanges): boolean {
    const live = docView();
    if (live.documentId !== documentId) return false;
    const liveIndex = live.finder?.current();
    const activeSection =
      liveIndex &&
      (live.parts?.context()?.section ??
        sectionsOf(liveIndex.doc)[
          sectionOf(liveIndex.doc, live.finder?.selection()?.focus.paragraph)
        ]);
    const now = activeSection?.page;
    if (now === undefined) return false;
    if (!changesPage(now, settings)) return true;
    if (!activeSection?.end) return apply({ type: 'setDocPage', ...settings });
    const { columns, border, color, lineNumbers, ...dimensions } = settings;
    const updated: DocPage = { ...now, ...dimensions };
    if (columns === null) delete updated.columns;
    else if (columns) updated.columns = columns;
    if (border === null) delete updated.border;
    else if (border) updated.border = border;
    if (lineNumbers === null) delete updated.lineNumbers;
    else if (lineNumbers) updated.lineNumbers = lineNumbers;
    if (color === null) delete updated.color;
    else if (color) updated.color = color;
    return apply({
      type: 'setParagraph',
      paragraph: activeSection.end,
      settings: { sectionEnd: updated },
    });
  }

  return (
    <RibbonTab label="Layout">
      <Group name="Page Setup">
        <MenuButton
          label="Margins"
          icon="layout:margins-normal"
          text
          disabled={disabled}
          menu={() => [
            ...MARGIN_PRESETS.map(({ label, icon, margins, preview }) => ({
              label,
              icon,
              preview,
              checked: sameMargins(page.margins, margins),
              run: () => setPage({ margins }),
            })),
            { type: 'divider' },
            {
              label: 'Custom Margins…',
              icon: 'layout:margins-custom',
              run: () =>
                openDialog((close) => (
                  <CustomMargins page={page} setPage={setPage} close={close} />
                )),
            },
          ]}
        />
        <MenuButton
          label="Orientation"
          icon="layout:landscape"
          text
          disabled={disabled}
          menu={() =>
            (['Portrait', 'Landscape'] as const).map((label) => {
              const horizontal = label === 'Landscape';
              return {
                label,
                icon: `layout:${label.toLowerCase()}`,
                preview: horizontal ? 'Wide page' : 'Tall page',
                checked: landscape === horizontal,
                run: () => setPage(orientPaper(page, horizontal)),
              };
            })
          }
        />
        <MenuButton
          label="Size"
          icon="layout:paper"
          text
          disabled={disabled}
          menu={() => [
            ...PAPER_PRESETS.map(({ label, note, width, height }) => {
              const size = orientPaper({ width, height }, landscape);
              return {
                label,
                icon: 'layout:paper',
                preview: note,
                checked: samePaper(page, size),
                run: () => setPage(size),
              };
            }),
            { type: 'divider' },
            {
              label: 'More Paper Sizes…',
              run: () =>
                openDialog((close) => <PaperSize page={page} setPage={setPage} close={close} />),
            },
          ]}
        />
        <ColumnsMenu page={page} setPage={setPage} disabled={disabled} />
        <MenuButton
          label="Breaks"
          icon="layout:breaks"
          text
          disabled={view.mode === 'Viewing' || !canInsertBreak(current, view.selection)}
          menu={() => [
            {
              label: 'Page',
              icon: 'layout:breaks',
              preview: 'Start the next page here.',
              run: () => insertPageBreak(editor),
            },
            {
              label: 'Column',
              icon: 'layout:columns',
              preview: 'Start text in the next column.',
              run: () => insertPageBreak(editor, 'column'),
            },
            { type: 'heading', label: 'Section Breaks' },
            ...(Object.keys(breakNames) as SectionStart[]).map((kind) => ({
              label: breakNames[kind],
              icon: 'layout:breaks',
              preview: sectionDescriptions[kind],
              run: () => insertPageBreak(editor, kind),
            })),
          ]}
        />
        <LineNumbersMenu page={page} setPage={setPage} disabled={disabled} />
      </Group>
      <LayoutParagraph
        documentId={documentId}
        index={current}
        selection={view.selection}
        styles={view.styles}
        focusEditor={focusEditor}
      />
      <Group name="Page Background">
        <Button
          label="Page Borders"
          icon="layout:entire-model"
          text
          disabled={disabled}
          onClick={() =>
            openDialog((close) => (
              <PageBorders border={page.border} setPage={setPage} close={close} />
            ))
          }
        />
        <MenuButton
          label="Page Color"
          icon="fill-color"
          text
          disabled={disabled}
          menuRole="dialog"
          menuClassName="x-color-menu"
          menu={() =>
            wordColorEntries((color) => setPage({ color }), {
              title: 'Page Color',
              none: 'No Color',
              value: page.color,
            })
          }
        />
      </Group>
    </RibbonTab>
  );
}
