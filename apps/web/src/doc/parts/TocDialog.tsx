import { useState } from 'react';
import type { Toc, TocOptions, TabLeader } from '@usual-office/core';
import { RibbonDialog, RibbonField } from '../../editor/ribbon/controls.tsx';
import { docView } from '../docState.ts';

export function TocDialog({ toc, close }: { toc?: Toc | undefined; close: () => void }) {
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
        const view = docView(),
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
        <select
          disabled={!options.pageNumbers || !options.rightAlign}
          value={options.leader}
          onChange={(e) => setOptions({ ...options, leader: e.target.value as TabLeader })}
        >
          <option value="none">None</option>
          <option value="dot">Dots</option>
          <option value="hyphen">Dashes</option>
          <option value="underscore">Underline</option>
        </select>
      </RibbonField>
    </RibbonDialog>
  );
}
