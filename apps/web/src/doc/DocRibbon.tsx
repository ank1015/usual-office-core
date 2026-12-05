// The document tabs use the model’s ribbon and File menu.

import './doc.css';
import { memo, useEffect } from 'react';
import { setRibbonTab } from '../editor/ribbon/commands.ts';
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
export const DocRibbon = memo(
  function DocRibbon(props: DocRibbonProps) {
    const tabs = useDocView(contextualTabs);
    const picture = useDocView(({ index, selection }) =>
      Boolean(index && selection && selectedPictureEnd(index, selection)),
    );
    useEffect(() => {
      if (picture) setRibbonTab({ tab: 'Picture', collapsed: false });
    }, [picture]);
    return (
      <DocRibbonContext value={props}>
        <Ribbon
          end={
            <div className="doc-mode">
              <ModeMenu />
              <CommentsButton />
            </div>
          }
          tabs={picture ? [...tabs, { name: 'Picture', Commands: PictureRibbon }] : tabs}
        />
      </DocRibbonContext>
    );
  },
  (a, b) =>
    a.actions === b.actions &&
    (Object.keys(a.state) as (keyof typeof a.state)[]).every((k) => {
      if (k === 'styles')
        return (
          a.state.styles.length === b.state.styles.length &&
          a.state.styles.every((v, i) => v === b.state.styles[i])
        );
      if (k === 'list') return JSON.stringify(a.state.list) === JSON.stringify(b.state.list);
      return a.state[k] === b.state[k];
    }),
);
