import { Button, Group, MenuButton } from '../../editor/ribbon/controls.tsx';
import { useDocView } from '../docState.ts';

import { formatPageNumbers } from './HeaderFooterTab.tsx';

export function HeaderFooterGroup() {
  const { parts } = useDocView();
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
export function PageNumbers() {
  const { parts } = useDocView();
  return (
    <MenuButton
      label="Page Numbers"
      icon="parts:number"
      text
      menu={() => [
        ...(['header', 'footer'] as const).map((part) => ({
          label: part === 'header' ? 'Top of Page' : 'Bottom of Page',
          submenu: (['left', 'center', 'right'] as const).map((align) => ({
            label: align[0]?.toUpperCase() + align.slice(1),
            run: () => parts?.number(part, align),
          })),
        })),
        { label: 'Page X of Y', run: () => parts?.number('footer', 'center', true) },
        { label: 'Format Page Numbers…', run: formatPageNumbers },
        { label: 'Remove Page Numbers', run: () => parts?.removeNumbers() },
      ]}
    />
  );
}
