// What the editor shows of a tab, by its kind (decision 0020). The file's own parts (its name,
// saving, sharing, versions, the tab bar, the panes) are the workbook's, in `SheetEditor`; these
// are the open tab's. Every kind the engine has is here, or this does not compile.

import type { SheetKind } from '@usual-office/core';
import { type ComponentType, useState } from 'react';

import { DocTabBody, DocTabRibbon, DocTabStatus } from '../doc/DocTab.tsx';

import { StatusBar } from './bottom/StatusBar.tsx';
import { CommentCard } from './comments/CommentCard.tsx';
import { type Editor, useEditor } from './editor.tsx';
import { Grid } from './Grid.tsx';
import { LinkLayer } from './links/LinkLayer.tsx';
import { GridMenu } from './menu/GridMenu.tsx';
import { NoteBoxes } from './notes/NoteBoxes.tsx';
import { PageBody } from './page/PageBody.tsx';
import { PageRibbon } from './page/PageRibbon.tsx';
import { PageStatus } from './page/PageStatus.tsx';
import { WorkbookRibbon } from './ribbon/WorkbookRibbon.tsx';
import { SheetPanels } from './SheetPanels.tsx';
import { TablePopups } from './table/TablePopups.tsx';

export type TabView = {
  /** Over the tab: its ribbon. */
  Ribbon: ComponentType;
  /** The tab itself, above the tab bar. */
  Body: ComponentType<{ id: string }>;
  /** Under the tab bar. */
  Status: ComponentType;
  /** What opens over the tab: its menus, cards and panels. */
  Over: ComponentType;
};

function SheetBody() {
  const editor = useEditor();
  return <Grid key={`${editor.sheet}:${editor.opening}`} />;
}

function SheetOver() {
  return (
    <>
      <GridMenu />
      <SheetPanels />
      <CommentCard />
      <NoteBoxes />
      <LinkLayer />
      <TablePopups />
    </>
  );
}

// Each is looked up as it is drawn, not as this module loads: the ribbon's modules come back
// here (Version History shows a tab too).
export const TAB_VIEWS: Record<SheetKind, TabView> = {
  sheet: {
    Ribbon: () => <WorkbookRibbon />,
    Body: SheetBody,
    Status: () => <StatusBar />,
    Over: SheetOver,
  },
  // A page (decision 0021): over it only the panes and dialogs every tab has.
  html: {
    Ribbon: () => <PageRibbon />,
    Body: PageBody,
    Status: () => <PageStatus />,
    Over: () => null,
  },
  // A document (decision 0029): its text on its pages, edited as in Word.
  doc: {
    Ribbon: () => <DocTabRibbon />,
    Body: () => <DocTabBody />,
    Status: () => <DocTabStatus />,
    Over: () => null,
  },
};

/** How the editor's open tab is shown. */
export function openTab({ sheet, sheets }: Pick<Editor, 'sheet' | 'sheets'>): TabView {
  return TAB_VIEWS[sheets.find((s) => s.id === sheet)?.kind ?? 'sheet'];
}

const PAGE_LIMIT = 4;

/** Recency decides which pages stay. A stable order keeps React from moving a live iframe. */
export function TabBodies() {
  const editor = useEditor();
  const { sheet, sheets } = editor;
  const tab = openTab(editor);
  const Page = TAB_VIEWS.html.Body;
  const [recent, setRecent] = useState<string[]>([]);
  let kept = recent.filter((id) =>
    sheets.some((s) => s.id === id && s.kind === 'html' && !s.hidden),
  );
  if (tab === TAB_VIEWS.html && kept.at(-1) !== sheet) {
    kept = [...kept.filter((id) => id !== sheet), sheet].slice(-PAGE_LIMIT);
  }
  if (kept.length !== recent.length || kept.some((id, i) => id !== recent[i])) setRecent(kept);
  return (
    <>
      {tab !== TAB_VIEWS.html && <tab.Body id={sheet} />}
      {kept.toSorted().map((id) => (
        <Page key={id} id={id} />
      ))}
    </>
  );
}
