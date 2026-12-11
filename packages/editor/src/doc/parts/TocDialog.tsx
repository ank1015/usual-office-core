import { Select } from '../../editor/ribbon/Select.tsx';
import { useState } from 'react';
import type { Toc, TocOptions } from '@usual-office/core/docs';
import { RibbonDialog, RibbonField } from '../../editor/ribbon/controls.tsx';
import { useDocState } from '../docState.ts';

export function TocDialog({ toc, close }: { toc?: Toc | undefined; close: () => void }) {
  const docState = useDocState();
  const [levels, setLevels] = useState(toc?.levels ?? 3);
  const [options, setOptions] = useState<TocOptions>(
    toc?.options ?? { leader: 'dot', pageNumbers: true, rightAlign: true, hyperlinks: true },
  );
  const choices = [
    ['pageNumbers', 'Show page numbers'],
    ['rightAlign', 'Right-align page numbers'],
    ['hyperlinks', 'Use hyperlinks'],
  ] as const;
  return (
    <RibbonDialog
      title="Custom Table of Contents"
      close={close}
      action="OK"
      disabled={!Number.isInteger(levels) || levels < 1 || levels > 9}
      submit={() => {
        const view = docState.view(),
          selection = view.selection;
        if (toc && selection)
          view.finder?.perform({
            selection,
            ops: [{ type: 'setToc', toc: toc.id, levels, options }],
          });
        else view.parts?.contents(false, { levels, options });
        close();
      }}
    >
      <RibbonField label="Show levels">
        <input
          type="number"
          min="1"
          max="9"
          value={levels || ''}
          onChange={(e) => setLevels(Number(e.target.value))}
        />
      </RibbonField>
      {choices.map(([k, label]) => (
        <label key={k}>
          <input
            type="checkbox"
            disabled={k === 'rightAlign' && !options.pageNumbers}
            checked={options[k]}
            onChange={(e) => setOptions({ ...options, [k]: e.target.checked })}
          />
          {label}
        </label>
      ))}
      <RibbonField label="Tab leader">
        <Select
          label={'Tab leader'}
          value={options.leader}
          options={
            [
              { value: 'none', label: 'None' },
              { value: 'dot', label: 'Dots' },
              { value: 'hyphen', label: 'Dashes' },
              { value: 'underscore', label: 'Underline' },
            ] as const
          }
          onChange={(leader) => setOptions({ ...options, leader })}
          disabled={!options.pageNumbers || !options.rightAlign}
        />
      </RibbonField>
    </RibbonDialog>
  );
}
