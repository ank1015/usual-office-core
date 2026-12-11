import { type ComponentType, memo, useMemo, useRef } from 'react';

import { type Editor, EditorContext, useEditor } from '../editor.tsx';
import { useLatest } from '../useLatest.ts';
import { useSearching } from '../../editor/ribbon/commands.ts';
import { MenuButton } from '../../editor/ribbon/controls.tsx';
import { Ribbon as BaseRibbon, type RibbonTabSpec } from '../../editor/ribbon/DocumentRibbon.tsx';
import { openCommentsPane } from '../comments/CommentsPane.tsx';
import { COMMENTS_PANE } from '../comments/navigate.ts';
import { resetSheetMode, setSheetMode, sheetModesFor, useSheetMode } from '../sheetMode.ts';
import { useSheetScope } from '../scope.ts';
import { useContextualTabs } from './contextualTabs.ts';
import { DataRibbon } from './DataRibbon.tsx';
import { FormulasRibbon } from './FormulasRibbon.tsx';
import { DrawRibbon } from './draw/DrawRibbon.tsx';
import { HelpRibbon } from './HelpRibbon.tsx';
import { HomeRibbon, PaintFormat } from './HomeRibbon.tsx';
import { Icon } from '../../editor/ribbon/Icon.tsx';
import { InsertRibbon } from './InsertRibbon.tsx';
import { KeyTips } from './KeyTips.tsx';
import { LayoutRibbon } from './LayoutRibbon.tsx';
import { ViewRibbon } from './ViewRibbon.tsx';
import { ReviewRibbon } from './ReviewRibbon.tsx';
import { closePane, usePaneId } from './hosts.tsx';
import { BuiltIn } from '../../extensions/BuiltIn.tsx';

export type { RibbonTabSpec };

const SHEET_TABS: readonly RibbonTabSpec[] = [
  { name: 'Home', keyTip: 'H', Commands: HomeRibbon },
  { name: 'Insert', keyTip: 'N', Commands: InsertRibbon },
  { name: 'Page Layout', keyTip: 'P', Commands: LayoutRibbon },
  { name: 'Formulas', keyTip: 'M', Commands: FormulasRibbon },
  { name: 'Data', keyTip: 'A', Commands: DataRibbon },
  { name: 'Review', keyTip: 'R', Commands: ReviewRibbon },
  { name: 'View', keyTip: 'W', Commands: ViewRibbon },
  { name: 'Help', keyTip: 'Y1', Commands: HelpRibbon },
  { name: 'Draw', keyTip: 'JI', Commands: DrawRibbon },
];

function liveEditor(current: () => Editor): Editor {
  return new Proxy({} as Editor, { get: (_, key) => Reflect.get(current(), key) });
}

const TabBody = memo(function TabBody({
  Commands,
  shown,
}: {
  Commands: ComponentType;
  shown: boolean;
}) {
  const editor = useEditor();
  const searching = useSearching();
  const latest = useLatest(editor);
  const standIn = useMemo(() => liveEditor(latest), [latest]);
  const body = useMemo(() => <Commands />, [Commands]);
  return <EditorContext value={shown || searching ? editor : standIn}>{body}</EditorContext>;
});

export function WorkbookRibbon() {
  const contextual = useContextualTabs();
  const viewing = useSheetMode() === 'Viewing';
  const scope = useSheetScope();
  const area = useRef<HTMLDivElement>(null);
  return (
    <>
      <PaintFormat />
      <BaseRibbon
        tabs={[...SHEET_TABS, ...contextual]}
        areaRef={area}
        tabListLabel="Workbook commands"
        contextualFrom={SHEET_TABS.length}
        keyTips
        viewing={viewing}
        focusOnToggle
        syncActiveTab
        onUnmount={() => resetSheetMode(scope)}
        renderTab={(Commands, shown) => <TabBody Commands={Commands} shown={shown} />}
        end={
          <div className="x-mode">
            <ModeMenu />
            <BuiltIn name="usual-office.comments">
              <CommentsButton />
            </BuiltIn>
          </div>
        }
        after={<KeyTips area={area} />}
      />
    </>
  );
}

const MODE_ICON = { Editing: 'review:editing', Viewing: 'review:viewing' } as const;

function ModeMenu() {
  const mode = useSheetMode();
  const scope = useSheetScope();
  return (
    <MenuButton
      label={mode}
      text
      icon={MODE_ICON[mode]}
      menu={() =>
        sheetModesFor(scope).map((choice) => ({
          label: choice,
          icon: MODE_ICON[choice],
          checked: choice === mode,
          run: () => setSheetMode(scope, choice),
        }))
      }
    />
  );
}

function CommentsButton() {
  const scope = useSheetScope();
  const open = usePaneId() === COMMENTS_PANE;
  return (
    <button
      type="button"
      className="x-btn doc-comments-button"
      aria-label="Comments"
      aria-pressed={open}
      onPointerDown={(e) => e.preventDefault()}
      onClick={() => (open ? closePane(scope) : openCommentsPane(scope))}
    >
      <Icon icon="review:show-comments" size={16} />
      <span>Comments</span>
    </button>
  );
}
