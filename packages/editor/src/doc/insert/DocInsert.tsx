// A document's Insert tab (spec/docs/insert.md), as Word's: each group in a file of its own.

import './insert.css';

import { RibbonTab } from '../../editor/ribbon/controls.tsx';
import { PagesGroup } from './PagesGroup.tsx';
import { TablesGroup } from './TablesGroup.tsx';
import { IllustrationsGroup } from './IllustrationsGroup.tsx';
import { LinksGroup } from './LinksGroup.tsx';
import { HeaderFooterGroup } from './HeaderFooterGroup.tsx';
import { SymbolsGroup } from './SymbolsGroup.tsx';

import { InsertCommentGroup } from '../review/ReviewRibbon.tsx';
import { BuiltIn } from '../../extensions/BuiltIn.tsx';

export function DocInsert() {
  return (
    <RibbonTab label="Insert">
      <PagesGroup />
      <TablesGroup />
      <IllustrationsGroup />
      <LinksGroup />
      <BuiltIn name={'usual-office.comments'}>
        <InsertCommentGroup />
      </BuiltIn>
      <HeaderFooterGroup />
      <SymbolsGroup />
    </RibbonTab>
  );
}
