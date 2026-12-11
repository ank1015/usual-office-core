import { useState } from 'react';
import { useEditor } from '../editor/editor.tsx';
import { usePreferences } from '../host.tsx';
import { openDialog, RibbonDialog } from '../editor/ribbon/controls.tsx';
import { autoCorrectLabels, autoCorrectOptions, saveAutoCorrectOptions } from './autoCorrect.ts';

export function openAutoCorrectOptions() {
  openDialog((close) => <AutoCorrectDialog close={close} />);
}

function AutoCorrectDialog({ close }: { close: () => void }) {
  const { focusEditor } = useEditor();
  const preferences = usePreferences();
  const [options, setOptions] = useState(() => autoCorrectOptions(preferences));
  return (
    <RibbonDialog
      title="AutoCorrect"
      action="OK"
      close={close}
      submit={() => {
        saveAutoCorrectOptions(options, preferences);
        close();
        focusEditor();
      }}
    >
      {(Object.keys(autoCorrectLabels) as (keyof typeof autoCorrectLabels)[]).map((rule) => (
        <label key={rule}>
          <input
            type="checkbox"
            checked={options[rule]}
            onChange={(event) => setOptions({ ...options, [rule]: event.target.checked })}
          />
          {autoCorrectLabels[rule]}
        </label>
      ))}
    </RibbonDialog>
  );
}
