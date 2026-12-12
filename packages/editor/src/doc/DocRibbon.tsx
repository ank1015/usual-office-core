// The document tabs use the model’s ribbon and File menu.

import './doc.css';
import { type ComponentType, memo, useCallback, useEffect, useMemo, useRef } from 'react';
import { setRibbonTab, useSearching } from '../editor/ribbon/commands.ts';
import { useEditorInstance } from '../host.tsx';
import { PictureRibbon } from './picture/PictureRibbon.tsx';
import { selectedPictureEnd } from './picture/edits.ts';

import { Ribbon, type RibbonTabSpec } from '../editor/ribbon/DocumentRibbon.tsx';
import { DocHome, DocRibbonContext } from './DocHome.tsx';
import { DocLayout } from './DocLayout.tsx';
import { DocReferences } from './DocReferences.tsx';
import { DocReview, DocViewRibbon } from './DocReviewView.tsx';
import { DocInsert } from './insert/DocInsert.tsx';
import { DocHelp } from './help/DocHelp.tsx';
import type { DocRibbonProps } from './ribbonState.ts';

import { TableDesign, TableLayout } from './table/TableRibbon.tsx';
import { useDocView } from './docState.ts';

import { CommentsButton, ModeMenu } from './review/ReviewRibbon.tsx';

const TABS: readonly RibbonTabSpec[] = [
  { name: 'Home', Commands: DocHome },
  { name: 'Insert', Commands: DocInsert },
  { name: 'Layout', Commands: DocLayout },
  { name: 'References', Commands: DocReferences },
  { name: 'Review', Commands: DocReview },
  { name: 'View', Commands: DocViewRibbon },
  { name: 'Help', Commands: DocHelp },
];

import { HeaderFooterTab } from './insert/HeaderFooterTab.tsx';
import { surfaceAt } from './parts/indexes.ts';
const MARGIN_TABS = [...TABS, { name: 'Header & Footer', Commands: HeaderFooterTab }];
const LINKED_TABLE_TABS = [...TABS, { name: 'Table Design', Commands: TableDesign }];
const TABLE_TABS = [
  ...TABS,
  { name: 'Table Design', Commands: TableDesign },
  { name: 'Table Layout', Commands: TableLayout },
];

import type { DocView } from './docState.ts';
import { BuiltIn } from '../extensions/BuiltIn.tsx';
function contextualTabs({ index, selection, body, selectedLinkedTable }: DocView) {
  const part = surfaceAt(body, selection?.focus.paragraph)?.part;
  const inside = selection && index?.cells.has(selection.focus.paragraph);
  return selectedLinkedTable &&
    body?.doc.blocks.some((b) => b.kind === 'linked' && b.id === selectedLinkedTable)
    ? LINKED_TABLE_TABS
    : part && 'margin' in part
      ? MARGIN_TABS
      : inside
        ? TABLE_TABS
        : TABS;
}
const PICTURE_TAB: RibbonTabSpec = { name: 'Picture', Commands: PictureRibbon };

const RIBBON_END = (
  <div className="doc-mode">
    <ModeMenu />
    <BuiltIn name={'usual-office.comments'}>
      <CommentsButton />
    </BuiltIn>
  </div>
);

/** Gates hidden Docs ribbon tabs (mirroring Sheets' `WorkbookRibbon`): keeps each tab mounted so
 * command search finds every command, while freezing `DocRibbonContext` while hidden. */
const DocTabBody = memo(function DocTabBody({
  Commands,
  shown,
  ribbon,
}: {
  Commands: ComponentType;
  shown: boolean;
  ribbon: DocRibbonProps;
}) {
  const searching = useSearching();
  const active = shown || searching;
  const kept = useRef(ribbon);
  if (active) kept.current = ribbon;
  const body = useMemo(() => <Commands />, [Commands]);
  return <DocRibbonContext value={kept.current}>{body}</DocRibbonContext>;
});

export const DocRibbon = memo(function DocRibbon({ state, actions }: DocRibbonProps) {
  const baseTabs = useDocView(contextualTabs);
  const picture = useDocView(({ index, selection }) =>
    Boolean(index && selection && selectedPictureEnd(index, selection)),
  );
  const editor = useEditorInstance();
  useEffect(() => {
    if (picture) setRibbonTab({ tab: 'Picture', collapsed: false }, editor);
  }, [picture, editor]);
  const tabs = useMemo(
    () => (picture ? [...baseTabs, PICTURE_TAB] : baseTabs),
    [baseTabs, picture],
  );
  const ribbonValue = useMemo<DocRibbonProps>(() => ({ state, actions }), [state, actions]);
  const renderTab = useCallback(
    (Commands: ComponentType, shown: boolean) => (
      <DocTabBody Commands={Commands} shown={shown} ribbon={ribbonValue} />
    ),
    [ribbonValue],
  );
  return (
    <DocRibbonContext value={ribbonValue}>
      <Ribbon end={RIBBON_END} tabs={tabs} renderTab={renderTab} />
    </DocRibbonContext>
  );
});
