import { Select } from '../../editor/ribbon/Select.tsx';
import { useState } from 'react';
import type { PageNumberFormat, SectionOptions } from '@usual-office/core/docs';
import {
  Button,
  Group,
  MenuButton,
  RibbonDialog,
  RibbonField,
  RibbonTab,
} from '../../editor/ribbon/controls.tsx';
import { openDialog } from '../../editor/ribbon/hosts.tsx';
import { useDocView, sameValues, useDocState, currentDocState } from '../docState.ts';
import { surfaceAt } from '../parts/indexes.ts';
import { PageNumbers } from './HeaderFooterGroup.tsx';

const formats: Record<PageNumberFormat, string> = {
  decimal: '1, 2, 3, …',
  lowerRoman: 'i, ii, iii, …',
  upperRoman: 'I, II, III, …',
  lowerLetter: 'a, b, c, …',
  upperLetter: 'A, B, C, …',
};
export function formatPageNumbers() {
  const docState = currentDocState();
  const parts = docState.view().parts;
  const options = parts?.context()?.section.page.section;
  openDialog((close) => <NumberDialog options={options} close={close} />);
}
function NumberDialog({
  options,
  close,
}: {
  options: SectionOptions | undefined;
  close: () => void;
}) {
  const docState = useDocState();
  const [format, setFormat] = useState<PageNumberFormat>(options?.numberFormat ?? 'decimal');
  const [restart, setRestart] = useState(options?.numberStart !== undefined);
  const [start, setStart] = useState(String(options?.numberStart ?? 1));
  const valid = !restart || (/^\d+$/.test(start) && Number(start) <= 2147483647);
  return (
    <RibbonDialog
      title="Page Number Settings"
      close={close}
      action="OK"
      disabled={!valid}
      submit={() => {
        docState.view().parts?.setOptions({
          numberFormat: format,
          numberStart: restart ? Number(start) : undefined,
        });
        close();
      }}
    >
      <RibbonField label="Number format">
        <Select
          label="Number format"
          value={format}
          options={(Object.keys(formats) as PageNumberFormat[]).map((value) => ({
            value,
            label: formats[value],
          }))}
          onChange={setFormat}
        />
      </RibbonField>
      <div className="doc-number-start" role="radiogroup" aria-label="Page numbering">
        <label>
          <input type="radio" checked={!restart} onChange={() => setRestart(false)} />
          Continue from previous section
        </label>
        <div>
          <label>
            <input type="radio" checked={restart} onChange={() => setRestart(true)} />
            Start at:
          </label>
          <input
            aria-label="Starting page number"
            type="number"
            min="0"
            disabled={!restart}
            value={start}
            onChange={(e) => setStart(e.currentTarget.value)}
          />
        </div>
      </div>
    </RibbonDialog>
  );
}
export function HeaderFooterTab() {
  const view = useDocView(
      (v) => ({
        parts: v.parts,
        marginPage: v.marginPage,
        body: v.body,
        selection: v.selection,
        sectionLayout: v.sectionLayout,
      }),
      sameValues,
    ),
    parts = view.parts,
    ctx = parts?.context(view.marginPage, undefined, view.body);
  const active = surfaceAt(view.body, view.selection?.focus.paragraph)?.part;
  const part = active && 'margin' in active ? active.margin : 'header';
  const move = (di: number) => {
    const page = view.sectionLayout?.starts[(ctx?.i ?? 0) + di];
    if (page !== undefined) parts?.openMargin(part, page + 1, undefined, (ctx?.i ?? 0) + di);
  };
  const own = ctx?.section.page.section?.stories?.some(
    (s) => s.part === part && s.variant === ctx.variant,
  );
  return (
    <RibbonTab label="Header & Footer">
      <Group name="Page Numbers">
        <PageNumbers />
      </Group>
      <Group name="Navigation">
        <Button
          label="Go to Header"
          icon="parts:margin"
          text
          onClick={() => parts?.openMargin('header', view.marginPage)}
        />
        <Button
          label="Go to Footer"
          icon="parts:margin"
          text
          onClick={() => parts?.openMargin('footer', view.marginPage)}
        />
        <Button
          label="Previous"
          icon="chevron-left"
          text
          disabled={!ctx?.i}
          onClick={() => move(-1)}
        />
        <Button
          label="Next"
          icon="chevron-right"
          text
          disabled={!ctx || ctx.i + 1 >= ctx.sections.length}
          onClick={() => move(1)}
        />
        <Button
          label="Link to Previous"
          icon="link"
          text
          disabled={!ctx?.i}
          pressed={!!ctx?.i && !own}
          onClick={() => parts?.link(part)}
        />
      </Group>
      <Group name="Options">
        <MenuButton
          label="Options"
          icon="parts:margin"
          text
          menu={() => [
            {
              label: 'Different First Page',
              checkRole: 'menuitemcheckbox',
              checked: !!ctx?.section.page.section?.differentFirst,
              run: () =>
                parts?.setOptions({ differentFirst: !ctx?.section.page.section?.differentFirst }),
            },
            {
              label: 'Different Odd & Even Pages',
              checkRole: 'menuitemcheckbox',
              checked: !!ctx?.section.page.section?.differentEven,
              run: () =>
                parts?.setOptions({ differentEven: !ctx?.section.page.section?.differentEven }),
            },
          ]}
        />
      </Group>
      <Group name="Header and footer commands">
        <Button
          label="Remove Header"
          icon="delete"
          text
          onClick={() => parts?.removeMargin('header')}
        />
        <Button
          label="Remove Footer"
          icon="delete"
          text
          onClick={() => parts?.removeMargin('footer')}
        />
        <Button label="Close Preview" icon="close" text onClick={() => parts?.close()} />
      </Group>
    </RibbonTab>
  );
}
