// The Insert tab's dialogs and pane as PowerPoint for the web has them (SLIDES-RIBBON-003): Stock
// Images on its Icons tab, Link, the Footer pane, and the Symbol menu and dialog.
import type { Op } from '@usual-office/core/slides';
import { type ReactNode, useMemo, useRef, useState } from 'react';

import { openDialog, openPane, RibbonDialog } from '../../editor/ribbon/controls.tsx';
import type { MenuEntry } from '../../editor/ribbon/menu.tsx';
import { idMaker, run, selectedObjects } from '../commands.ts';
import type { SlidesBook } from '../slidesBook.ts';
import { notePointer } from '../SlidesRibbon.tsx';
import { plainText, typeText } from '../textEdit.ts';
import type { SlidesView } from '../view.ts';
import { ICON_CATEGORIES, ICONS, iconSvg, matches } from './icons.ts';
import { assetIds } from './pictures.ts';
import { isBuiltIn } from '../../extensions/registry.ts';

type Env = { book: SlidesBook; view: SlidesView };

/** A colour of the deck's theme, `#rrggbb`. */
export function themeColor(book: SlidesBook, name: string, fallback = '#000000'): string {
  try {
    const theme = book.deck.designContext().themes[0];
    const found = theme?.colors.find(([n]) => n === name)?.[1];
    return found ? `#${found.replace('#', '').slice(0, 6)}` : fallback;
  } catch {
    return fallback;
  }
}

function IconGlyph({ d }: { d: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="40"
      height="40"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={d} />
    </svg>
  );
}

/**
 * Insert › Icons: the Stock Images dialog on its Icons tab, the one kept. With `replace`, the
 * icon chosen swaps that picture (Picture › Change Picture › Icons).
 */
export function IconsDialog({
  book,
  view,
  close,
  replace,
}: Env & { close: () => void; replace?: string | undefined }) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string>();
  const [chosen, setChosen] = useState<string[]>([]);
  const chips = useRef<HTMLDivElement>(null);
  const shown = ICONS.filter((i) => matches(i, query) && (!category || i.category === category));
  const insert = () => {
    const { slide } = view.state;
    if (!slide || !chosen.length) return;
    const color = themeColor(book, 'dk1');
    const asset = assetIds(book);
    const svg = (name: string) => {
      const icon = ICONS.find((x) => x.name === name);
      return icon ? new TextEncoder().encode(iconSvg(icon, color)) : undefined;
    };
    close();
    if (replace) {
      const bytes = svg(chosen[0] ?? '');
      if (!bytes) return;
      const id = asset();
      run(book, [
        { type: 'addAsset', id, mime: 'image/svg+xml', bytes },
        { type: 'changePicture', shape: replace, asset: id },
      ]);
      return;
    }
    const { width, height } = book.deck.summary();
    const make = idMaker(book);
    const size = 96;
    const gap = 16;
    const total = chosen.length * size + (chosen.length - 1) * gap;
    const ops: Op[] = [];
    const ids: string[] = [];
    chosen.forEach((name, i) => {
      const bytes = svg(name);
      if (!bytes) return;
      const assetId = asset();
      const id = make.object(slide);
      ids.push(id);
      ops.push(
        { type: 'addAsset', id: assetId, mime: 'image/svg+xml', bytes },
        {
          type: 'addShape',
          id,
          on: slide,
          kind: 'picture',
          name: `Graphic ${i + 1}`,
          asset: assetId,
          x: Math.round((width - total) / 2 + i * (size + gap)),
          y: Math.round((height - size) / 2),
          width: size,
          height: size,
        },
      );
    });
    notePointer();
    if (run(book, ops)) view.set({ objects: ids, focus: 'slide' });
  };
  return (
    <RibbonDialog
      title="Stock Images"
      className="sl-icons-dialog"
      close={close}
      action="Insert"
      disabled={!chosen.length}
      submit={insert}
    >
      <div className="sl-dialog-tabs" role="tablist">
        <button type="button" role="tab" aria-selected="true">
          Icons
        </button>
      </div>
      <input
        className="sl-icons-search"
        type="search"
        aria-label="Search"
        placeholder="Search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className="sl-icons-chips-row">
        <div className="sl-icons-chips" ref={chips} role="group" aria-label="Categories">
          {ICON_CATEGORIES.map((c) => (
            <button
              key={c}
              type="button"
              className="sl-chip"
              aria-pressed={category === c}
              onClick={() => setCategory(category === c ? undefined : c)}
            >
              {c}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="sl-chips-next"
          aria-label="Next"
          onClick={() => chips.current?.scrollBy({ left: 240, behavior: 'smooth' })}
        >
          ›
        </button>
      </div>
      <div className="sl-icons-grid" role="group" aria-label="Icons">
        {shown.map((icon) => {
          const on = chosen.includes(icon.name);
          return (
            <button
              key={icon.name}
              type="button"
              className="sl-icon-tile"
              aria-label={icon.name}
              aria-pressed={on}
              data-tip={icon.name}
              onClick={() =>
                setChosen(
                  on
                    ? chosen.filter((n) => n !== icon.name)
                    : replace
                      ? [icon.name]
                      : [...chosen, icon.name],
                )
              }
            >
              <IconGlyph d={icon.d} />
            </button>
          );
        })}
      </div>
    </RibbonDialog>
  );
}

/** The text a link goes on: the selection being edited (or the word at the caret), or the
 * selected object's whole text. */
function linkTarget(book: SlidesBook, view: SlidesView) {
  const { editing } = view.state;
  if (editing) {
    let from = Math.min(editing.anchor, editing.focus);
    let to = Math.max(editing.anchor, editing.focus);
    if (from === to) {
      const text = plainText(book, editing.id);
      const word = /[\p{L}\p{N}_'-]/u;
      while (from > 0 && word.test(text[from - 1] ?? '')) from--;
      while (to < text.length && word.test(text[to] ?? '')) to++;
    }
    return { id: editing.id, from, to };
  }
  const object = selectedObjects(book, view).find((o) => o.text);
  return object ? { id: object.id, from: 0, to: plainText(book, object.id).length } : undefined;
}

/** Link is enabled while text is edited or a text object is selected. */
export function canLink(book: SlidesBook, view: SlidesView): boolean {
  return !!linkTarget(book, view);
}

/** Whether the deck's links are the editor's own, not replaced by a host's
 * (extensions/builtIns.ts). */
export function linksAreBuiltIn(book: SlidesBook): boolean {
  return isBuiltIn(book.editor, 'usual-office.links');
}

/** A menu's Insert Link, after a divider: none while a host replaces the built-in links. */
export function linkEntries(book: SlidesBook, view: SlidesView, disabled = false): MenuEntry[] {
  if (!linksAreBuiltIn(book)) return [];
  return [
    { type: 'divider' },
    {
      label: 'Insert Link',
      icon: 'insert:link',
      shortcut: 'mod+k',
      disabled,
      run: () => openLink(book, view),
    },
  ];
}

/** Insert › Link, the menus' Insert Link and ⌘K. */
export function openLink(book: SlidesBook, view: SlidesView): void {
  if (linksAreBuiltIn(book) && canLink(book, view))
    openDialog((close) => <LinkDialog book={book} view={view} close={close} />, view.editor);
}

type LinkTo = { url: string } | { slide: string } | { jump: string };

const JUMPS = [
  ['First Slide', 'first'],
  ['Last Slide', 'last'],
  ['Next Slide', 'next'],
  ['Previous Slide', 'previous'],
] as const;

/** Insert › Link (and a cell's Insert Link): Display text, then a webpage or a place in this
 * presentation. */
export function LinkDialog({ book, view, close }: Env & { close: () => void }) {
  const target = useMemo(() => linkTarget(book, view), [book, view]);
  const slides = book.deck.outline();
  const existing = useMemo(() => {
    if (!target) return undefined;
    try {
      const link = book.deck.textFormat(target.id, target.from, target.to).run.link;
      return link && link !== 'none' ? link : undefined;
    } catch {
      return undefined;
    }
  }, [book, target]);
  const selected = target ? plainText(book, target.id).slice(target.from, target.to) : '';
  const [text, setText] = useState(selected);
  const inPresentation = !!existing && /^(slide|jump):/.test(existing);
  const [tab, setTab] = useState<'web' | 'deck'>(inPresentation ? 'deck' : 'web');
  const [address, setAddress] = useState(existing && !inPresentation ? existing : '');
  const [place, setPlace] = useState(inPresentation ? (existing ?? '') : '');
  const [titles, setTitles] = useState(true);
  if (!target) return null;
  const chosen: LinkTo | undefined =
    tab === 'web'
      ? address.trim()
        ? { url: address.trim() }
        : undefined
      : place.startsWith('slide:')
        ? { slide: place.slice(6) }
        : place.startsWith('jump:')
          ? { jump: place.slice(5) }
          : undefined;
  const apply = () => {
    if (!chosen) return;
    close();
    const { from } = target;
    let { to } = target;
    const shown = text || ('url' in chosen ? chosen.url : '');
    const ops: Op[] = [];
    if (shown !== selected) {
      ops.push({ type: 'replaceText', target: target.id, from, to, text: shown });
      to = from + shown.length;
    }
    if (from === to) return;
    ops.push({ type: 'setLink', target: target.id, from, to, link: chosen });
    book.seal();
    if (run(book, ops) && view.state.editing?.id === target.id)
      view.set({ editing: { id: target.id, anchor: to, focus: to } });
    book.seal();
  };
  const index = view.state.slide ? slides.findIndex((s) => s.id === view.state.slide) : -1;
  const option = (value: string, label: string, disabled = false) => (
    <button
      key={value}
      type="button"
      role="option"
      className="sl-link-place"
      aria-selected={place === value}
      disabled={disabled}
      onClick={() => setPlace(value)}
    >
      {label}
    </button>
  );
  return (
    <RibbonDialog
      title="Link"
      className="sl-link-dialog"
      close={close}
      action="Insert"
      disabled={!chosen}
      submit={apply}
    >
      <label className="sl-link-text">
        <span>Display text:</span>
        <input value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <div className="sl-dialog-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'web'}
          onClick={() => setTab('web')}
        >
          Webpage or file
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'deck'}
          onClick={() => setTab('deck')}
        >
          This Presentation
        </button>
      </div>
      {tab === 'web' ? (
        <div className="sl-link-panel" role="tabpanel">
          <p>Link to a webpage or cloud file</p>
          <label className="sl-link-text">
            <span>Address:</span>
            <input
              type="url"
              value={address}
              data-dialog-initial
              onChange={(e) => setAddress(e.target.value)}
            />
          </label>
        </div>
      ) : (
        <div className="sl-link-panel sl-link-places" role="tabpanel">
          <p>Select a slide to link to:</p>
          <div role="listbox" aria-label="Select a slide to link to:">
            {JUMPS.map(([label, jump]) =>
              option(
                `jump:${jump}`,
                label,
                (jump === 'previous' && index === 0) ||
                  (jump === 'next' && index === slides.length - 1),
              ),
            )}
            <button
              type="button"
              className="sl-link-titles"
              aria-expanded={titles}
              onClick={() => setTitles(!titles)}
            >
              Slide Titles
            </button>
            {titles &&
              slides.map((s, i) =>
                option(`slide:${s.id}`, `${i + 1}. ${s.title ?? `Slide ${i + 1}`}`),
              )}
          </div>
        </div>
      )}
    </RibbonDialog>
  );
}

/** The footer and slide number shown on the slide, read from its placeholders. */
function footerState(book: SlidesBook, view: SlidesView) {
  const { slide } = view.state;
  const shapes = slide ? book.deck.slide(slide).shapes : [];
  const of = (type: string) => shapes.find((o) => o.placeholder?.type === type);
  const footer = of('ftr');
  return {
    footer: !!footer,
    text: footer ? plainText(book, footer.id) : '',
    number: !!of('sldNum'),
  };
}

function FooterPane({ book, view }: Env) {
  const [state] = useState(() => footerState(book, view));
  const [footer, setFooter] = useState(state.footer);
  const [text, setText] = useState(state.text);
  const [number, setNumber] = useState(state.number);
  const [notOnTitle, setNotOnTitle] = useState(false);
  return (
    <div className="sl-footer-pane">
      <label className="sl-pane-check">
        <input type="checkbox" checked={footer} onChange={(e) => setFooter(e.target.checked)} />
        Footer
      </label>
      <input
        className="sl-pane-field"
        aria-label="Footer text"
        value={text}
        disabled={!footer}
        onChange={(e) => setText(e.target.value)}
      />
      <label className="sl-pane-check">
        <input type="checkbox" checked={number} onChange={(e) => setNumber(e.target.checked)} />
        Slide Number
      </label>
      <label className="sl-pane-check">
        <input
          type="checkbox"
          checked={notOnTitle}
          onChange={(e) => setNotOnTitle(e.target.checked)}
        />
        Don&apos;t show on title slide
      </label>
      <button
        type="button"
        className="sl-pane-button"
        onClick={() => {
          book.seal();
          run(book, [
            {
              type: 'setHeaderFooter',
              slides: 'all',
              footer: { show: footer, text },
              slideNumber: { show: number },
              hideOnTitle: notOnTitle,
            },
          ]);
          book.seal();
        }}
      >
        Apply to All
      </button>
    </div>
  );
}

/** Insert's header and footer ⌄ › Footer or Slide Number: the Footer pane. */
export function openFooterPane(book: SlidesBook, view: SlidesView): void {
  openPane(
    {
      id: 'slides-footer',
      title: 'Footer',
      render: () => <FooterPane book={book} view={view} />,
    },
    view.editor,
  );
}

/** Insert › Symbol ⌄'s 25, as PowerPoint for the web shows them. */
const MENU_SYMBOLS = [...'•€£¥©®™±≠≤≥÷×∞µαβπΩΣ°Δ☺♥₹'];

/** The Symbol dialog's characters: those, then punctuation and the accented Latin letters. */
const DIALOG_SYMBOLS = [
  ...MENU_SYMBOLS,
  ...'¿¡—…ÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÑÒÓÔÕÖÙÚÛÜßàáâãäåæçèéêëìíîïñòóôõöùúûüÿĞğİıŒœŞşŸ',
];

const NAMES: Record<string, string> = {
  '•': 'Bullet',
  '€': 'Euro Sign',
  '£': 'Pound Sign',
  '¥': 'Yen Sign',
  '©': 'Copyright Sign',
  '®': 'Registered Sign',
  '™': 'Trade Mark Sign',
  '±': 'Plus-Minus Sign',
  '≠': 'Not Equal To',
  '≤': 'Less-Than Or Equal To',
  '≥': 'Greater-Than Or Equal To',
  '÷': 'Division Sign',
  '×': 'Multiplication Sign',
  '∞': 'Infinity',
  µ: 'Micro Sign',
  α: 'Greek Small Letter Alpha',
  β: 'Greek Small Letter Beta',
  π: 'Greek Small Letter Pi',
  Ω: 'Greek Capital Letter Omega',
  Σ: 'Greek Capital Letter Sigma',
  '°': 'Degree Sign',
  Δ: 'Greek Capital Letter Delta',
  '☺': 'White Smiling Face',
  '♥': 'Black Heart Suit',
  '₹': 'Indian Rupee Sign',
  '¿': 'Inverted Question Mark',
  '¡': 'Inverted Exclamation Mark',
  '—': 'Em Dash',
  '…': 'Horizontal Ellipsis',
  Æ: 'Latin Capital Letter Ae',
  æ: 'Latin Small Letter Ae',
  ß: 'Latin Small Letter Sharp S',
  ı: 'Latin Small Letter Dotless I',
  Œ: 'Latin Capital Ligature Oe',
  œ: 'Latin Small Ligature Oe',
};

const MARKS: Record<string, string> = {
  '̀': 'Grave',
  '́': 'Acute',
  '̂': 'Circumflex',
  '̃': 'Tilde',
  '̆': 'Breve',
  '̇': 'Dot Above',
  '̈': 'Diaeresis',
  '̊': 'Ring Above',
  '̧': 'Cedilla',
};

/** A character's Unicode name, as the Symbol dialog shows it. */
export function unicodeName(char: string): string {
  const known = NAMES[char];
  if (known) return known;
  const [base = '', mark = ''] = [...char.normalize('NFD')];
  const capital = base !== base.toLowerCase();
  return `Latin ${capital ? 'Capital' : 'Small'} Letter ${base.toUpperCase()} With ${MARKS[mark] ?? ''}`;
}

/** Types a symbol at the caret (Symbol is enabled while text is edited). */
export function insertSymbol(book: SlidesBook, view: SlidesView, symbol: string): void {
  if (view.state.editing) typeText(book, view, symbol);
}

function SymbolDialog({ book, view, close }: Env & { close: () => void }) {
  const [picked, setPicked] = useState(DIALOG_SYMBOLS[0] ?? '');
  return (
    <RibbonDialog
      title="Symbol"
      className="sl-symbol-dialog"
      close={close}
      action="Insert"
      submit={() => insertSymbol(book, view, picked)}
      closeLabel="Close"
    >
      <div className="sl-symbol-grid" role="listbox" aria-label="Symbol">
        {DIALOG_SYMBOLS.map((c) => (
          <button
            key={c}
            type="button"
            role="option"
            aria-selected={picked === c}
            aria-label={unicodeName(c)}
            onClick={() => setPicked(c)}
            onDoubleClick={() => insertSymbol(book, view, c)}
          >
            {c}
          </button>
        ))}
      </div>
      <p className="sl-symbol-name">Unicode name:</p>
      <p className="sl-symbol-name">{unicodeName(picked)}</p>
    </RibbonDialog>
  );
}

/** Symbol ⌄: the 25 symbols under "Symbol", then More Symbols… */
export function symbolEntries(
  book: SlidesBook,
  view: SlidesView,
  open: (render: (close: () => void) => ReactNode) => void,
): MenuEntry[] {
  return [
    { type: 'heading', label: 'Symbol' },
    {
      type: 'custom',
      label: 'Symbols',
      render: (close) => (
        <div className="sl-symbol-menu" role="group" aria-label="Symbol">
          {MENU_SYMBOLS.map((c) => (
            <button
              key={c}
              type="button"
              aria-label={unicodeName(c)}
              data-tip={unicodeName(c)}
              onClick={() => {
                close();
                insertSymbol(book, view, c);
              }}
            >
              {c}
            </button>
          ))}
        </div>
      ),
    },
    {
      label: 'More Symbols…',
      run: () => open((close) => <SymbolDialog book={book} view={view} close={close} />),
    },
  ];
}
