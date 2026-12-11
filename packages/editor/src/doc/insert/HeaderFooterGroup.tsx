import { useInstance } from '../../host.tsx';
import { useState } from 'react';

import { Button, Group, MenuButton } from '../../editor/ribbon/controls.tsx';
import { Icon } from '../../editor/ribbon/Icon.tsx';
import { useDocView } from '../docState.ts';

import { formatPageNumbers } from './HeaderFooterTab.tsx';

export function HeaderFooterGroup() {
  const parts = useDocView((v) => v.parts);
  return (
    <Group name="Header & Footer">
      <Button
        label="Header & Footer"
        icon="parts:margin"
        text
        onClick={() => parts?.openMargin('header')}
      />
      <PageNumbers />
    </Group>
  );
}
type Part = 'header' | 'footer';
type Align = 'left' | 'center' | 'right';
const PLACES: readonly [Part, string][] = [
  ['header', 'Top'],
  ['footer', 'Bottom'],
];
const ALIGNS: readonly Align[] = ['left', 'center', 'right'];

/** Whether page numbers are put as "Page X of Y", as Word's Include Page Count; kept a session. */
/** Whether page numbers include the count, as last chosen in the editor. */
class IncludeCount {
  on = false;
  readonly set = (on: boolean) => {
    this.on = on;
  };
}

/** A page with "1" where the choice puts it, as Word's gallery draws them. */
function PlaceThumb({ part, align }: { part: Part; align: Align }) {
  const x = align === 'left' ? 6 : align === 'center' ? 20 : 34;
  const y = part === 'header' ? 10 : 50;
  return (
    <svg viewBox="0 0 40 56" width="40" height="56" aria-hidden="true">
      <rect x="0.5" y="0.5" width="39" height="55" fill="#fff" stroke="#8a8886" />
      <text x={x} y={y} fontSize="8" textAnchor="middle" fill="currentColor">
        1
      </text>
    </svg>
  );
}

function NumberGallery({ close }: { close: () => void }) {
  const parts = useDocView((v) => v.parts);
  const included = useInstance(IncludeCount, () => new IncludeCount());
  const [count, setCount] = useState(included.on);
  return (
    <div className="doc-page-numbers">
      <div className="x-menu-heading">Add to Header or Footer</div>
      {PLACES.map(([part, where]) => (
        <div key={part} className="doc-page-number-places">
          {ALIGNS.map((align) => {
            const name = `${where} ${align[0]?.toUpperCase()}${align.slice(1)}`;
            return (
              <button
                key={align}
                type="button"
                role="menuitem"
                aria-label={name}
                data-tip={name}
                onClick={() => {
                  close();
                  parts?.number(part, align, count);
                }}
              >
                <PlaceThumb part={part} align={align} />
              </button>
            );
          })}
        </div>
      ))}
      <button
        type="button"
        role="menuitemcheckbox"
        className="x-menu-item"
        aria-checked={count}
        onClick={() => {
          included.set(!count);
          setCount(!count);
        }}
      >
        <span className="doc-page-number-check" aria-hidden="true">
          {count ? <Icon icon="checkmark" /> : null}
        </span>
        Include Page Count
      </button>
    </div>
  );
}

export function PageNumbers() {
  const parts = useDocView((v) => v.parts);
  return (
    <MenuButton
      label="Page Numbers"
      icon="parts:number"
      text
      menu={() => [
        {
          type: 'custom',
          label: 'Page number positions',
          render: (close) => <NumberGallery close={close} />,
        },
        { label: 'Manage Page Number', icon: 'parts:settings', run: formatPageNumbers },
        { label: 'Remove Page Numbers', icon: 'parts:remove', run: () => parts?.removeNumbers() },
      ]}
    />
  );
}
