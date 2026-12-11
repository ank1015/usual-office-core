// Formulas, as Excel for the web's simplified ribbon has it (spec/reference/excel, 13, 14, 51,
// 52, 63, 64): Insert Function · AutoSum · Financial · Logical · Text · Date & Time · Lookup &
// Reference · Math & Trig · More Functions | Name Manager | Show Formulas | Calculation Options
// [Automatic] · Calculate Workbook · Calculate Sheet. Each category lists its functions A–Z;
// choosing one starts the formula in the active cell.

import type { CalculationMode, FunctionCategory } from '@usual-office/core/sheets';

import { type Editor, useEditor } from '../editor.tsx';
import { insertFunction } from '../formula/FunctionsMenu.tsx';
import {
  Button,
  ComboBox,
  Group,
  type MenuEntry,
  MenuButton,
  RibbonTab,
  SplitButton,
} from '../../editor/ribbon/controls.tsx';
import { autoSum } from './home/menus.tsx';
import { Icon } from '../../editor/ribbon/Icon.tsx';
import { functionsIn, MORE_CATEGORIES, RIBBON_CATEGORIES } from './formulas/functions.ts';
import { InsertFunctionDialog, openInsertFunction } from './formulas/InsertFunction.tsx';
import { openNameManager } from './formulas/definedNames.ts';
import './formulas/formulas.css';

/** Shown by the editor's panels: the formula bar's fx and More Functions open it. */
export const FunctionPicker = InsertFunctionDialog;

const MODES: [CalculationMode, string][] = [
  ['automatic', 'Automatic'],
  ['automaticExceptForDataTables', 'Automatic Except for Data Tables'],
  ['manual', 'Manual'],
];

/** A category's functions, A–Z. */
function categoryEntries(editor: Editor, category: FunctionCategory): MenuEntry[] {
  return [
    ...functionsIn(category).map((f) => ({
      label: f.name,
      run: () => {
        insertFunction(editor, f.name, false);
        editor.focusGrid();
      },
    })),
    { type: 'divider' },
    {
      label: 'Insert Function...',
      icon: 'formulas:insert-function',
      run: () => openInsertFunction(editor),
    },
  ];
}

function autoSumMenu(editor: Editor): MenuEntry[] {
  const item = (label: string, name: string, shortcut?: string): MenuEntry => ({
    label,
    ...(name === 'SUM' ? { icon: 'autosum' } : {}),
    ...(shortcut === undefined ? {} : { shortcut }),
    run: () => autoSum(editor, name),
  });
  return [
    item('Sum', 'SUM', 'alt+='),
    item('Average', 'AVERAGE'),
    item('Count Numbers', 'COUNT'),
    item('Max', 'MAX'),
    item('Min', 'MIN'),
    { type: 'divider' },
    {
      label: 'More Functions...',
      icon: 'formulas:insert-function',
      run: () => openInsertFunction(editor),
    },
  ];
}

export function FormulasRibbon() {
  const editor = useEditor();
  const mode = editor.workbook.calculationMode();
  const modeName = MODES.find(([m]) => m === mode)?.[1] ?? 'Automatic';
  const setMode = (next: CalculationMode) => {
    if (next !== mode) editor.apply({ type: 'setCalculationMode', mode: next });
    editor.focusGrid();
  };
  return (
    <RibbonTab>
      <Group name="Function Library">
        <Button
          label="Insert Function"
          icon="formulas:insert-function"
          text
          shortcut="shift+f3"
          onClick={() => openInsertFunction(editor)}
        />
        <SplitButton
          label="AutoSum"
          icon="autosum"
          shortcut="alt+="
          onClick={() => autoSum(editor, 'SUM')}
          menu={() => autoSumMenu(editor)}
        />
        {RIBBON_CATEGORIES.map((category) => (
          <MenuButton
            key={category.id}
            label={category.name}
            icon={category.icon}
            menuClassName="x-functions-menu"
            menu={() => categoryEntries(editor, category.id)}
          />
        ))}
        <MenuButton
          label="More Functions"
          icon="formulas:more-functions"
          menu={() =>
            MORE_CATEGORIES.filter((c) => functionsIn(c.id).length > 0).map((category) => ({
              label: category.name,
              icon: category.icon,
              submenu: () => categoryEntries(editor, category.id),
            }))
          }
        />
      </Group>
      <Group name="Defined Names">
        <Button
          label="Name Manager"
          icon="formulas:name-manager"
          text
          shortcut="mod+f3"
          onClick={() => openNameManager(editor)}
        />
      </Group>
      <Group name="Formula Auditing">
        <Button
          label="Show Formulas"
          icon="formulas:show-formulas"
          text
          shortcut="mod+`"
          pressed={editor.showFormulas}
          onClick={() => editor.setShowFormulas(!editor.showFormulas)}
        />
      </Group>
      <Group name="Calculation">
        <span className="x-calculation-label" aria-hidden="true">
          <Icon icon="formulas:calculation-options" />
          Calculation Options
        </span>
        <ComboBox
          label="Calculation Options"
          value={modeName}
          width={127}
          menuClassName="x-calculation-menu"
          menu={() =>
            MODES.map(([value, label]) => ({
              label,
              checked: value === mode,
              run: () => setMode(value),
            }))
          }
        />
        <Button
          label="Calculate Workbook"
          icon="formulas:calculate-workbook"
          text
          shortcut="f9"
          onClick={() => {
            editor.apply({ type: 'calculateWorkbook' });
            editor.focusGrid();
          }}
        />
        <Button
          label="Calculate Sheet"
          icon="formulas:calculate-sheet"
          text
          shortcut="shift+f9"
          onClick={() => {
            editor.apply({ type: 'calculateSheet', sheet: editor.sheet });
            editor.focusGrid();
          }}
        />
      </Group>
    </RibbonTab>
  );
}
