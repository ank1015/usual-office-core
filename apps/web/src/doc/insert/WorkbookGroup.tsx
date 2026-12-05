import { Button, Group } from '../../sheet/ribbon/controls.tsx';
import { openCellValue, openSheetTable } from './CellValueDialog.tsx';

export function WorkbookGroup() {
  return (
    <Group name="Workbook">
      <Button label="Cell Value" icon="doc:cell-value" text onClick={openCellValue} />
      <Button label="Sheet Table" icon="insert:table" onClick={openSheetTable} />
    </Group>
  );
}
