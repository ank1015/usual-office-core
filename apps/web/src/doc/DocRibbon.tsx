// The document tabs use the workbook’s ribbon and File menu.

import './doc.css';

import { Ribbon, type RibbonTabSpec } from '../sheet/ribbon/WorkbookRibbon.tsx';
import { DocHome, DocRibbonContext } from './DocHome.tsx';
import { DocLayout } from './DocLayout.tsx';
import { DocReferences } from './DocReferences.tsx';
import { DocReview, DocViewRibbon } from './DocReviewView.tsx';
import { DocInsert } from './insert/DocInsert.tsx';
import type { DocRibbonProps } from './ribbonState.ts';

import { SheetTableDesign, TableDesign, TableLayout } from './table/TableRibbon.tsx';
import { useDocView } from './docState.ts';

import { ModeMenu } from './review/ReviewRibbon.tsx';

const TABS: readonly RibbonTabSpec[] = [
  { name: 'Home', Commands: DocHome },
  { name: 'Insert', Commands: DocInsert },
  { name: 'Layout', Commands: DocLayout },
  { name: 'References', Commands: DocReferences },
  { name: 'Review', Commands: DocReview },
  { name: 'View', Commands: DocViewRibbon },
];

const TABLE_TABS = [
  ...TABS,
  { name: 'Table Design', Commands: TableDesign },
  { name: 'Table Layout', Commands: TableLayout },
];

const SHEET_TABLE_TABS = [...TABS, { name: 'Table Design', Commands: SheetTableDesign }];

export function DocRibbon(props: DocRibbonProps) {
  const { index, selection, sheetTable } = useDocView();
  const linked =
    sheetTable && index?.doc.blocks.some((b) => b.kind === 'sheetTable' && b.id === sheetTable);
  const inside = selection && index?.cells.has(selection.focus.paragraph);
  return (
    <DocRibbonContext value={props}>
      <Ribbon
        end={
          <div className="doc-mode">
            <ModeMenu />
          </div>
        }
        tabs={linked ? SHEET_TABLE_TABS : inside ? TABLE_TABS : TABS}
      />
    </DocRibbonContext>
  );
}
