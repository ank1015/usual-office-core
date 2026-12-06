// The print view, as Excel for the web's (spec/reference/excel/55): "Back to workbook" at the
// top left, the preview of a page on the left with page navigation, and on the right the
// printer and the settings in cards that fold away: Page setup, Format options, Headers and
// footers, Print titles. Page Setup, File › Print and Ctrl+P open it. Its settings are the
// sheet's own, changed by operations (so each is undone as one); what to print and Ignore print
// area are the view's. Print hands the pages to the browser's print, which also saves PDFs.

import {
  fromA1,
  type HeaderFooter,
  type HeaderFooterText,
  type LineSpan,
  type PageSetup,
  type PaperSize,
  type PrintScope,
  toA1,
} from '@usual-office/core/sheets';
import { type ReactNode, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { useEditor } from '../editor.tsx';
import { useFileInfo } from '../../editor/fileInfo.ts';
import { closePanel } from '../panels.ts';
import { RibbonDialog } from '../ribbon/controls.tsx';
import { openDialog } from '../ribbon/hosts.tsx';
import { Icon, type IconRef } from '../ribbon/Icon.tsx';
import { Dropdown, type MenuEntry, MenuEntries, useDropdown } from '../ribbon/menu.tsx';
import { type Page, readSheet } from './pages.ts';
import { setViewOptions } from '../viewOptions.ts';
import { PrintPage } from './PrintPage.tsx';

/** Excel's paper sizes, as its list names them. */
export const PAPERS: [PaperSize, string][] = [
  ['letter', 'Letter (8.5"x11")'],
  ['legal', 'Legal (8.5"x14")'],
  ['statement', 'Statement (5.5"x8.5")'],
  ['executive', 'Executive (7.25"x10.5")'],
  ['a3', 'A3 (11.69"x16.54")'],
  ['a4', 'A4 (8.27"x11.69")'],
  ['a5', 'A5 (5.83"x8.27")'],
  ['b4', 'B4 (10.12"x14.33")'],
  ['b5', 'B5 (7.17"x10.12")'],
  ['tabloid', 'Tabloid (11"x17")'],
];

const SCOPES: [PrintScope, string, string][] = [
  ['sheet', 'Active sheet', 'layout:active-sheet'],
  ['workbook', 'Entire workbook', 'layout:entire-workbook'],
  ['selection', 'Selection', 'layout:selection'],
];

const MARGINS = [
  ['normal', 'Normal', 'layout:margins-normal'],
  ['wide', 'Wide', 'layout:margins-wide'],
  ['narrow', 'Narrow', 'layout:margins-narrow'],
] as const;

const SCALES = [
  ['actual', 'No scaling', 'layout:scale-none'],
  ['fitPage', 'Fit sheet on one page', 'layout:scale-fit-sheet'],
  ['fitColumns', 'Fit all columns on one page', 'layout:scale-fit-columns'],
  ['fitRows', 'Fit all rows on one page', 'layout:scale-fit-rows'],
] as const;

/** The codes a header or footer can hold, as Excel's buttons insert them. */
const CODES = [
  ['&P', 'Page number'],
  ['&N', 'Number of pages'],
  ['&D', 'Date'],
  ['&T', 'Time'],
  ['&F', 'File name'],
  ['&A', 'Sheet name'],
] as const;

/** The margins in inches, as the engine has Excel's. */
function marginInches(margins: PageSetup['margins']) {
  if (margins === 'wide') return { top: 1, bottom: 1, left: 1, right: 1 };
  if (margins === 'narrow') return { top: 0.75, bottom: 0.75, left: 0.25, right: 0.25 };
  if (margins === 'normal') return { top: 0.75, bottom: 0.75, left: 0.7, right: 0.7 };
  return margins.custom;
}

function marginNote(margins: PageSetup['margins']) {
  const { top, bottom, left, right } = marginInches(margins);
  return `Top: ${top}″   Bottom: ${bottom}″\nLeft: ${left}″   Right: ${right}″`;
}

/** The left and right margins, where the header and footer are drawn between. */
function sideMargins(margins: PageSetup['margins']): [number, number] {
  const { left, right } = marginInches(margins);
  return [left, right];
}

export function PrintView() {
  const editor = useEditor();
  const file = useFileInfo();
  const { workbook, workbookId, sheets, sheet, selection } = editor;
  const dialog = useRef<HTMLDialogElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const preview = useRef<HTMLDivElement>(null);
  const [scope, setScope] = useState<PrintScope>('sheet');
  const [ignore, setIgnore] = useState(false);
  const [at, setAt] = useState(0);
  const [room, setRoom] = useState(0);
  const layout = workbook.pageLayout(sheet);
  const { setup } = layout;
  const update = (patch: Partial<PageSetup>) =>
    editor.apply({ type: 'setPageSetup', sheet, setup: { ...setup, ...patch } });

  useLayoutEffect(() => {
    const el = dialog.current;
    const grid = document.querySelector<HTMLElement>('.sheet-surface [role=grid]');
    const left = grid?.scrollLeft,
      top = grid?.scrollTop;
    if (el !== null && !el.open) el.showModal();
    back.current?.focus({ preventScroll: true });
    return () => {
      if (grid && left !== undefined && top !== undefined) grid.scrollTo(left, top);
    };
  }, []);

  useLayoutEffect(() => {
    setViewOptions(workbookId, sheet, { pageBreaks: true }, editor.view.layout.view?.gridlines);
  }, [workbookId, sheet, editor.view.layout.view?.gridlines]);

  useLayoutEffect(() => {
    const box = preview.current;
    if (box === null) return;
    const watch = new ResizeObserver(() => setRoom(box.clientWidth));
    watch.observe(box);
    return () => watch.disconnect();
  }, []);

  // When the view opened: what a header's date and time show.
  const [now] = useState(() => new Date());
  const result = (() => {
    try {
      const planned = workbook.printPlan({
        sheet,
        scope,
        ignorePrintArea: ignore,
        ...(scope === 'selection' ? { selection: selection.last } : {}),
        fields: {
          fileName: file?.bookName ?? '',
          date: now.toLocaleDateString(),
          time: now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
        },
      });
      const bySheet = new Map<string, Page['sheet']>();
      const pages = planned.map((plan) => {
        let data = bySheet.get(plan.sheet);
        if (!data) {
          data = readSheet(
            workbook,
            plan.sheet,
            sheets.find((entry) => entry.id === plan.sheet)?.name ?? '',
          );
          bySheet.set(plan.sheet, data);
        }
        const page: Page = { sheet: data, rows: plan.rows, cols: plan.columns, scale: plan.scale };
        const sides = sideMargins(plan.setup.margins);
        return {
          plan,
          page,
          sides,
          pageName: `paper${Math.round(plan.paperWidth)}x${Math.round(plan.paperHeight)}`,
        };
      });
      return { pages };
    } catch (error) {
      return { pages: [], error: error instanceof Error ? error.message : String(error) };
    }
  })();
  const { pages } = result;
  const shown = Math.min(at, Math.max(0, pages.length - 1));
  const current = pages[shown];

  function close() {
    dialog.current?.close();
    closePanel();
    editor.focusGrid();
  }

  const namedPaper = new Map(
    pages.map(({ pageName, plan }) => [
      pageName,
      `@page ${pageName} { size: ${plan.paperWidth / 96}in ${plan.paperHeight / 96}in; margin: 0; }`,
    ]),
  );
  const zoom = current && room > 48 ? (room - 48) / current.plan.paperWidth : 1;
  const margins = setup.margins;
  const marginName = typeof margins === 'string' ? margins : 'custom';
  const scale = setup.scale.type;
  const shownScale = SCALES.find(([type]) => type === scale);

  return (
    <dialog
      ref={dialog}
      className="x-print"
      aria-label="Print"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <div className="x-print-bar">
        <button type="button" ref={back} className="x-print-back" onClick={close}>
          <Icon icon="layout:back" size={16} />
          Back to workbook
        </button>
      </div>
      <div className="x-print-body">
        <section ref={preview} className="x-print-preview" aria-label="Print preview">
          {current === undefined ? (
            <div className="x-print-empty">
              <Icon icon="layout:nothing-to-print" size={144} />
              <p>{result.error ?? "We didn't find anything to print."}</p>
            </div>
          ) : (
            <>
              <div
                className="x-print-paper"
                style={{
                  width: current.plan.paperWidth * zoom,
                  height: current.plan.paperHeight * zoom,
                }}
              >
                <div style={{ zoom }}>
                  <PrintPage
                    page={current.page}
                    plan={current.plan}
                    sides={current.sides}
                    label={`Page ${shown + 1} of ${pages.length}`}
                  />
                </div>
              </div>
              <PageNavigation at={shown} count={pages.length} go={setAt} />
            </>
          )}
        </section>
        <aside className="x-print-settings" aria-label="Print settings">
          <h2 className="x-print-heading">Printer</h2>
          <div className="x-printer">
            <button
              type="button"
              className="x-print-button"
              disabled={pages.length === 0}
              onClick={() => window.print()}
            >
              <Icon icon="layout:printer" size={24} />
              <span>Print</span>
            </button>
            <div className="x-printer-side">
              <Choice
                label="Printer"
                text="My local printer"
                icon="layout:printer"
                small
                entries={() => [{ label: 'My local printer', checked: true, run: () => {} }]}
              />
              <p className="x-printer-note">
                <Icon icon="layout:info" size={12} />
                Print from printers already installed on your device.
              </p>
            </div>
          </div>

          <Card title="Page setup">
            <Choice
              label="Print"
              text={SCOPES.find(([value]) => value === scope)?.[1] ?? ''}
              icon={SCOPES.find(([value]) => value === scope)?.[2]}
              entries={() =>
                SCOPES.map(([value, label, icon]) => ({
                  label,
                  icon,
                  checked: value === scope,
                  run: () => {
                    setScope(value);
                    setAt(0);
                  },
                }))
              }
            />
            <Check label="Ignore print area" checked={ignore} onChange={setIgnore} />
            <Choice
              label="Paper size"
              text={PAPERS.find(([paper]) => paper === setup.paper)?.[1] ?? ''}
              icon="layout:paper"
              entries={() =>
                PAPERS.map(([paper, label]) => ({
                  label,
                  icon: 'layout:paper',
                  checked: paper === setup.paper,
                  run: () => update({ paper }),
                }))
              }
            />
            <Choice
              label="Orientation"
              text={setup.orientation === 'portrait' ? 'Portrait' : 'Landscape'}
              icon={`layout:${setup.orientation}`}
              entries={() =>
                (['portrait', 'landscape'] as const).map((orientation) => ({
                  label: orientation === 'portrait' ? 'Portrait' : 'Landscape',
                  icon: `layout:${orientation}`,
                  checked: setup.orientation === orientation,
                  run: () => update({ orientation }),
                }))
              }
            />
            <Choice
              label="Page margins"
              text={MARGINS.find(([name]) => name === marginName)?.[1] ?? 'Custom margins'}
              icon={`layout:margins-${marginName}`}
              entries={() => [
                ...MARGINS.map(([name, label, icon]): MenuEntry => ({
                  label,
                  icon,
                  note: marginNote(name),
                  checked: marginName === name,
                  run: () => update({ margins: name }),
                })),
                {
                  label: 'Custom margins…',
                  icon: 'layout:margins-custom',
                  checked: marginName === 'custom',
                  run: () => openCustomMargins(setup, update),
                },
              ]}
            />
            <Choice
              label="Scaling"
              text={shownScale?.[1] ?? 'Custom scaling'}
              icon={shownScale?.[2] ?? 'layout:scale-custom'}
              entries={() => [
                ...SCALES.map(([type, label, icon]): MenuEntry => ({
                  label,
                  icon,
                  checked: scale === type,
                  run: () => update({ scale: { type } }),
                })),
                {
                  label: 'Custom scaling…',
                  icon: 'layout:scale-custom',
                  checked: shownScale === undefined,
                  run: () => openCustomScaling(setup, update),
                },
              ]}
            />
          </Card>

          <Card title="Format options">
            <Check
              label="Gridlines"
              checked={setup.gridlines}
              onChange={(gridlines) => update({ gridlines })}
            />
            <Check
              label="Row and column headings"
              checked={setup.headings}
              onChange={(headings) => update({ headings })}
            />
            <Check
              label="Black and white"
              checked={setup.color === 'blackAndWhite'}
              onChange={(on) => update({ color: on ? 'blackAndWhite' : 'color' })}
            />
            <h4 className="x-print-subheading">Center on page</h4>
            <Check
              label="Horizontally"
              checked={setup.centering.horizontal}
              onChange={(horizontal) => update({ centering: { ...setup.centering, horizontal } })}
            />
            <Check
              label="Vertically"
              checked={setup.centering.vertical}
              onChange={(vertical) => update({ centering: { ...setup.centering, vertical } })}
            />
          </Card>

          <HeadersAndFooters texts={layout.headerFooter} sheet={sheet} />
          <PrintTitles
            key={sheet}
            rows={layout.printTitles?.rows}
            columns={layout.printTitles?.columns}
            setup={setup}
            update={update}
          />
        </aside>
      </div>
      <style>{[...namedPaper.values()].join('\n')}</style>
      {createPortal(
        <div className="sheet-print-root" role="document" aria-label="Printed pages">
          {pages.map(({ plan, page, pageName, sides }, i) => (
            <PrintPage key={i} page={page} plan={plan} sides={sides} pageName={pageName} />
          ))}
        </div>,
        document.body,
      )}
    </dialog>
  );
}

function PageNavigation({
  at,
  count,
  go,
}: {
  at: number;
  count: number;
  go: (page: number) => void;
}) {
  const [draft, setDraft] = useState<string>();
  return (
    <nav className="x-print-nav" aria-label="Pages">
      <button
        type="button"
        className="x-print-nav-button"
        aria-label="Previous page"
        disabled={at === 0}
        onClick={() => go(at - 1)}
      >
        <Icon icon="chevron-left" size={16} />
      </button>
      <input
        className="x-print-page-box"
        aria-label="Page number"
        inputMode="numeric"
        value={draft ?? String(at + 1)}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setDraft(e.currentTarget.value)}
        onBlur={() => {
          const n = Number(draft);
          if (Number.isInteger(n) && n >= 1 && n <= count) go(n - 1);
          setDraft(undefined);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
      />
      <span className="x-print-page-count">of {count}</span>
      <button
        type="button"
        className="x-print-nav-button"
        aria-label="Next page"
        disabled={at >= count - 1}
        onClick={() => go(at + 1)}
      >
        <Icon icon="chevron-right" size={16} />
      </button>
    </nav>
  );
}

/** A card of settings with its title, which folds it away and opens it again. */
function Card({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(true);
  const id = useId();
  return (
    <section className="x-print-card" aria-labelledby={`${id}-title`}>
      <h3 className="x-print-card-title">
        <button
          type="button"
          id={`${id}-title`}
          aria-expanded={open}
          aria-controls={`${id}-body`}
          onClick={() => setOpen(!open)}
        >
          <span>{title}</span>
          <Icon icon={open ? 'chevron-up' : 'chevron-down'} size={16} />
        </button>
      </h3>
      <div className="x-print-card-body" id={`${id}-body`} hidden={!open}>
        {children}
      </div>
    </section>
  );
}

/** Fluent's dropdown: a box with the value (and its icon) that drops down the choices. */
function Choice({
  label,
  text,
  icon,
  entries,
  small,
}: {
  label: string;
  text: string;
  icon: IconRef;
  entries: () => MenuEntry[];
  small?: boolean;
}) {
  const state = useDropdown();
  const button = useRef<HTMLButtonElement>(null);
  // Choosing gives the keyboard back to the box, not to the cells behind the view.
  const refocus = (list: MenuEntry[]): MenuEntry[] =>
    list.map((entry) =>
      entry.type === undefined || entry.type === 'item'
        ? {
            ...entry,
            run: () => {
              button.current?.focus();
              entry.run?.();
            },
          }
        : entry,
    );
  return (
    <div className={small ? 'x-print-field x-print-field-small' : 'x-print-field'}>
      {small ? null : (
        <div className="x-print-label" aria-hidden="true">
          {label}
        </div>
      )}
      <button
        ref={button}
        type="button"
        role="combobox"
        className="x-print-select"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={state.open}
        data-open={state.open || undefined}
        onClick={(e) => state.toggle(e.currentTarget)}
      >
        {icon === undefined ? null : <Icon icon={icon} size={16} />}
        <span className="x-print-select-text">{text}</span>
        <Icon icon="chevron-down" size={16} />
      </button>
      <Dropdown state={state} label={label} className="x-print-menu">
        {() => <MenuEntries entries={refocus(entries())} />}
      </Dropdown>
    </div>
  );
}

function Check({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="x-print-check">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.currentTarget.checked)}
      />
      <span>{label}</span>
    </label>
  );
}

function openCustomMargins(setup: PageSetup, update: (patch: Partial<PageSetup>) => boolean) {
  const start = marginInches(setup.margins);
  openDialog((close) => <CustomMargins start={start} close={close} update={update} />);
}

function CustomMargins({
  start,
  close,
  update,
}: {
  start: { top: number; bottom: number; left: number; right: number };
  close: () => void;
  update: (patch: Partial<PageSetup>) => boolean;
}) {
  const [values, setValues] = useState(() =>
    Object.fromEntries(Object.entries(start).map(([side, n]) => [side, String(n)])),
  );
  const numbers = Object.fromEntries(
    Object.entries(values).map(([side, text]) => [side, Number(text)]),
  ) as typeof start;
  const valid = Object.values(values).every((text) => text.trim() !== '' && Number(text) >= 0);
  return (
    <RibbonDialog
      title="Custom Margins"
      close={close}
      action="OK"
      disabled={!valid}
      submit={() => {
        if (update({ margins: { custom: numbers } })) close();
      }}
    >
      <div className="x-print-dialog-grid">
        {(['top', 'bottom', 'left', 'right'] as const).map((side) => (
          <label key={side} className="ribbon-field">
            <span>{side[0]?.toUpperCase() + side.slice(1)} (inches)</span>
            <input
              type="number"
              min={0}
              step={0.05}
              value={values[side]}
              onChange={(e) => setValues({ ...values, [side]: e.currentTarget.value })}
            />
          </label>
        ))}
      </div>
    </RibbonDialog>
  );
}

/** Whether a text is a whole number from `low` to `high`. */
function whole(text: string, low: number, high: number) {
  const n = Number(text);
  return text.trim() !== '' && Number.isInteger(n) && n >= low && n <= high;
}

function openCustomScaling(setup: PageSetup, update: (patch: Partial<PageSetup>) => boolean) {
  openDialog((close) => <CustomScaling scale={setup.scale} close={close} update={update} />);
}

function CustomScaling({
  scale,
  close,
  update,
}: {
  scale: PageSetup['scale'];
  close: () => void;
  update: (patch: Partial<PageSetup>) => boolean;
}) {
  const [fit, setFit] = useState(scale.type === 'fitTo');
  const [percent, setPercent] = useState(String(scale.type === 'custom' ? scale.percent : 100));
  const [wide, setWide] = useState(String(scale.type === 'fitTo' ? scale.width : 1));
  const [tall, setTall] = useState(String(scale.type === 'fitTo' ? scale.height : 1));
  const valid = fit
    ? whole(wide, 0, 32767) && whole(tall, 0, 32767) && Number(wide) + Number(tall) > 0
    : whole(percent, 10, 400);
  return (
    <RibbonDialog
      title="Custom Scaling"
      close={close}
      action="OK"
      disabled={!valid}
      submit={() => {
        const next: PageSetup['scale'] = fit
          ? { type: 'fitTo', width: Number(wide), height: Number(tall) }
          : { type: 'custom', percent: Number(percent) };
        if (update({ scale: next })) close();
      }}
    >
      <div className="x-print-scaling" role="radiogroup" aria-label="Scaling">
        <label className="x-print-radio">
          <input type="radio" name="scaling" checked={!fit} onChange={() => setFit(false)} />
          Adjust to
          <input
            type="number"
            aria-label="Percent of normal size"
            min={10}
            max={400}
            value={percent}
            onChange={(e) => {
              setPercent(e.currentTarget.value);
              setFit(false);
            }}
          />
          % normal size
        </label>
        <label className="x-print-radio">
          <input type="radio" name="scaling" checked={fit} onChange={() => setFit(true)} />
          Fit to
          <input
            type="number"
            aria-label="Pages wide"
            min={0}
            value={wide}
            onChange={(e) => {
              setWide(e.currentTarget.value);
              setFit(true);
            }}
          />
          page(s) wide by
          <input
            type="number"
            aria-label="Pages tall"
            min={0}
            value={tall}
            onChange={(e) => {
              setTall(e.currentTarget.value);
              setFit(true);
            }}
          />
          tall
        </label>
      </div>
    </RibbonDialog>
  );
}

const SECTIONS = ['left', 'center', 'right'] as const;
const PARTS = [
  ['header', 'Header'],
  ['footer', 'Footer'],
  ['firstHeader', 'First page header'],
  ['firstFooter', 'First page footer'],
] as const;

const EMPTY_TEXT: HeaderFooterText = { left: '', center: '', right: '' };
const NO_HEADER_FOOTER: HeaderFooter = {
  header: EMPTY_TEXT,
  footer: EMPTY_TEXT,
  differentFirst: false,
  firstHeader: EMPTY_TEXT,
  firstFooter: EMPTY_TEXT,
};

/** The header and footer, each in three sections, with Excel's codes to insert. */
function HeadersAndFooters({
  texts = NO_HEADER_FOOTER,
  sheet,
}: {
  texts?: HeaderFooter | undefined;
  sheet: string;
}) {
  const editor = useEditor();
  const latest = useRef(texts);
  useLayoutEffect(() => {
    latest.current = texts;
  });
  // The section last typed in: where a code goes.
  const last = useRef<{ input: HTMLInputElement; commit: (text: string) => void }>(null);
  const parts = texts.differentFirst ? PARTS : PARTS.slice(0, 2);
  const set = (next: HeaderFooter) =>
    editor.apply({ type: 'setHeaderFooter', sheet, headerFooter: next });
  const commitTo = (part: (typeof PARTS)[number][0], section: (typeof SECTIONS)[number]) => {
    return (text: string) => {
      const now = latest.current;
      if (text !== now[part][section]) set({ ...now, [part]: { ...now[part], [section]: text } });
    };
  };
  return (
    <Card title="Headers and footers">
      {parts.map(([part, name]) => (
        <fieldset key={part} className="x-print-sections">
          <legend className="x-print-label">{name}</legend>
          {SECTIONS.map((section) => (
            <TextBox
              key={section}
              label={`${name} ${section}`}
              placeholder={section[0]?.toUpperCase() + section.slice(1)}
              value={texts[part][section]}
              commit={commitTo(part, section)}
              onFocusBox={(input, commit) => {
                last.current = { input, commit };
              }}
            />
          ))}
        </fieldset>
      ))}
      <div className="x-print-codes" role="group" aria-label="Insert">
        {CODES.map(([code, name]) => (
          <button
            key={code}
            type="button"
            className="x-print-code"
            aria-label={`Insert ${name}`}
            data-tip={`${name} (${code})`}
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => {
              const target = last.current;
              if (target === null || !target.input.isConnected) return;
              const { input } = target;
              input.setRangeText(
                code,
                input.selectionStart ?? input.value.length,
                input.selectionEnd ?? input.value.length,
                'end',
              );
              target.commit(input.value);
            }}
          >
            {code}
          </button>
        ))}
      </div>
      <Check
        label="Different first page"
        checked={texts.differentFirst}
        onChange={(differentFirst) => set({ ...latest.current, differentFirst })}
      />
    </Card>
  );
}

/** A text box that commits what was typed when it is left or Enter is pressed. */
function TextBox({
  label,
  placeholder,
  value,
  commit,
  invalid,
  onFocusBox,
}: {
  label: string;
  placeholder: string;
  value: string;
  commit: (text: string) => void;
  invalid?: boolean;
  onFocusBox?: (input: HTMLInputElement, commit: (text: string) => void) => void;
}) {
  const [draft, setDraft] = useState<string>();
  const done = (text: string) => {
    setDraft(undefined);
    commit(text);
  };
  return (
    <input
      className="x-print-input"
      aria-label={label}
      placeholder={placeholder}
      aria-invalid={invalid || undefined}
      value={draft ?? value}
      onChange={(e) => setDraft(e.currentTarget.value)}
      onFocus={(e) => onFocusBox?.(e.currentTarget, done)}
      onBlur={(e) => done(e.currentTarget.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') done(e.currentTarget.value);
      }}
    />
  );
}

/** `1:2` for rows 1 to 2, `A:B` for columns A to B, Excel's `$` allowed; empty for none. */
function parseSpan(text: string, columns: boolean): LineSpan | undefined | 'invalid' {
  const plain = text.replaceAll('$', '').replaceAll(' ', '').toUpperCase();
  if (plain === '') return undefined;
  const match = (columns ? /^([A-Z]+)(?::([A-Z]+))?$/ : /^(\d+)(?::(\d+))?$/).exec(plain);
  if (match === null || match[1] === undefined) return 'invalid';
  const index = (part: string) => (columns ? fromA1(`${part}1`).col : Number(part) - 1);
  const start = index(match[1]);
  const end = index(match[2] ?? match[1]);
  if (start < 0 || end < start) return 'invalid';
  return { start, end };
}

function spanText(span: LineSpan | undefined, columns: boolean) {
  if (span === undefined) return '';
  const name = (at: number) => (columns ? toA1(0, at).slice(0, -1) : String(at + 1));
  return `$${name(span.start)}:$${name(span.end)}`;
}

function sameSpan(a: LineSpan | undefined, b: LineSpan | undefined) {
  return a?.start === b?.start && a?.end === b?.end;
}

function PrintTitles({
  rows,
  columns,
  setup,
  update,
}: {
  rows: LineSpan | undefined;
  columns: LineSpan | undefined;
  setup: PageSetup;
  update: (patch: Partial<PageSetup>) => boolean;
}) {
  const editor = useEditor();
  const [invalid, setInvalid] = useState<'rows' | 'columns'>();
  const commit = (which: 'rows' | 'columns', text: string) => {
    const span = parseSpan(text, which === 'columns');
    if (span === 'invalid') {
      setInvalid(which);
      return;
    }
    setInvalid(undefined);
    const next = { rows, columns, [which]: span };
    if (sameSpan(next.rows, rows) && sameSpan(next.columns, columns)) return;
    editor.apply({
      type: 'setPrintTitles',
      sheet: editor.sheet,
      ...(next.rows === undefined ? {} : { rows: next.rows }),
      ...(next.columns === undefined ? {} : { columns: next.columns }),
    });
  };
  const order = setup.pageOrder ?? 'downThenOver';
  return (
    <Card title="Print titles">
      {(
        [
          ['rows', 'Rows to repeat at top', rows, '$1:$1'],
          ['columns', 'Columns to repeat at left', columns, '$A:$A'],
        ] as const
      ).map(([which, label, span, example]) => (
        <div key={which} className="x-print-field">
          <div className="x-print-label" aria-hidden="true">
            {label}
          </div>
          <TextBox
            label={label}
            placeholder={example}
            value={spanText(span, which === 'columns')}
            invalid={invalid === which}
            commit={(text) => commit(which, text)}
          />
        </div>
      ))}
      <Check
        label="Repeat frozen rows"
        checked={setup.repeatFrozenRows}
        onChange={(repeatFrozenRows) => update({ repeatFrozenRows })}
      />
      <div className="x-print-label" id="x-print-order">
        Page order
      </div>
      <div role="radiogroup" aria-labelledby="x-print-order">
        {(
          [
            ['downThenOver', 'Down, then over'],
            ['overThenDown', 'Over, then down'],
          ] as const
        ).map(([value, label]) => (
          <label key={value} className="x-print-check">
            <input
              type="radio"
              name="x-print-order"
              checked={order === value}
              onChange={() => update({ pageOrder: value })}
            />
            <span>{label}</span>
          </label>
        ))}
      </div>
    </Card>
  );
}
