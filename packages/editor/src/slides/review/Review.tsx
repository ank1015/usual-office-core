// Review's proofing as PowerPoint for the web has it (`148-` to `152-`): Proofing ⌄ (Hide
// Proofing Errors, Editor Settings), Mark All as Read, a marked word's Spelling › in its
// right-click menu, and Set Proofing Language's Language dialog. Editor Settings keeps the
// Spelling options the speller has; Consistency's checks are not made, so they are left out.
import { useState } from 'react';

import { Button, MenuButton, openDialog, RibbonDialog } from '../../editor/ribbon/controls.tsx';
import type { MenuEntry } from '../../editor/ribbon/menu.tsx';
import { run, textTargets } from '../commands.ts';
import type { SlidesBook } from '../slidesBook.ts';
import type { SlidesView } from '../view.ts';
import {
  DEFAULTS,
  hideErrors,
  ignoreOnce,
  loadDictionary,
  marks,
  proofing,
  type Settings,
  setSettings,
  suggestionsFor,
  useProofing,
} from './proofing.ts';
import { useEditorInstance } from '../../host.tsx';

type Env = { book: SlidesBook; view: SlidesView };

const SPELLING: [keyof Settings, string][] = [
  ['uppercase', 'Ignore words in UPPERCASE'],
  ['numbers', 'Ignore words with numbers'],
  ['addresses', 'Ignore Internet and file addresses'],
  ['repeated', 'Flag repeated words'],
];

function EditorSettings({ close }: { close: () => void }) {
  const [settings, setDraft] = useState(proofing().settings);
  return (
    <RibbonDialog
      title="Editor Settings"
      close={close}
      className="sl-editor-settings"
      submit={() => {
        setSettings(settings);
        close();
      }}
      buttons={
        <button type="button" onClick={() => setDraft(DEFAULTS)}>
          Reset All
        </button>
      }
    >
      <fieldset className="sl-editor-settings-list">
        <legend>Spelling</legend>
        {SPELLING.map(([key, label]) => (
          <label key={key}>
            <input
              type="checkbox"
              checked={settings[key]}
              onChange={(e) => setDraft({ ...settings, [key]: e.currentTarget.checked })}
            />
            {label}
          </label>
        ))}
      </fieldset>
    </RibbonDialog>
  );
}

export function ProofingButton() {
  const { hidden } = useProofing();
  const editor = useEditorInstance();
  return (
    <MenuButton
      label="Proofing"
      icon="sinsert:spelling"
      text
      menu={() => [
        {
          label: 'Hide Proofing Errors',
          icon: 'sinsert:hide-proofing',
          checked: hidden,
          checkRole: 'menuitemcheckbox',
          run: () => hideErrors(!hidden),
        },
        {
          label: 'Editor Settings',
          icon: 'doc:paragraph-options',
          run: () => openDialog((close) => <EditorSettings close={close} />, editor),
        },
      ]}
    />
  );
}

/** Nothing is ever unread here: comments come only from this device. */
export function MarkAllAsRead() {
  return (
    <Button label="Mark All as Read" icon="sinsert:mark-read" text disabled onClick={() => {}} />
  );
}

// The tags the Language dialog lists, by their English names.
const TAGS = [
  'af-ZA',
  'ar-SA',
  'bg-BG',
  'ca-ES',
  'cs-CZ',
  'cy-GB',
  'da-DK',
  'de-AT',
  'de-CH',
  'de-DE',
  'el-GR',
  'en-AU',
  'en-CA',
  'en-GB',
  'en-IE',
  'en-IN',
  'en-NZ',
  'en-US',
  'en-ZA',
  'es-ES',
  'es-MX',
  'es-US',
  'et-EE',
  'eu-ES',
  'fa-IR',
  'fi-FI',
  'fr-BE',
  'fr-CA',
  'fr-CH',
  'fr-FR',
  'ga-IE',
  'gl-ES',
  'he-IL',
  'hi-IN',
  'hr-HR',
  'hu-HU',
  'id-ID',
  'is-IS',
  'it-IT',
  'ja-JP',
  'ko-KR',
  'lt-LT',
  'lv-LV',
  'ms-MY',
  'nb-NO',
  'nl-BE',
  'nl-NL',
  'pl-PL',
  'pt-BR',
  'pt-PT',
  'ro-RO',
  'ru-RU',
  'sk-SK',
  'sl-SI',
  'sr-Latn-RS',
  'sv-SE',
  'th-TH',
  'tr-TR',
  'uk-UA',
  'vi-VN',
  'zh-CN',
  'zh-TW',
];

function languages(): [string, string][] {
  let names: Intl.DisplayNames | undefined;
  try {
    names = new Intl.DisplayNames(['en'], { type: 'language' });
  } catch {
    names = undefined;
  }
  return TAGS.map((tag): [string, string] => {
    const name = names?.of(tag) ?? tag;
    // PowerPoint's form: "English (U.S.)", "English (U.K.)".
    const shown = name
      .replace(/ \((United States)\)$/, ' (U.S.)')
      .replace(/ \((United Kingdom)\)$/, ' (U.K.)')
      .replace(/^(American|British|Australian|Canadian) English$/, (_, w: string) =>
        w === 'American'
          ? 'English (U.S.)'
          : w === 'British'
            ? 'English (U.K.)'
            : `English (${w === 'Australian' ? 'Australia' : 'Canada'})`,
      );
    return [tag, shown];
  }).toSorted((a, b) => a[1].localeCompare(b[1]));
}

/** The text Set Proofing Language marks: the selection, or the whole text at a caret. */
function proofTargets(book: SlidesBook, view: SlidesView) {
  return textTargets(book, view).map((t) => {
    if (t.from !== t.to) return t;
    let length = 0;
    try {
      length = book.deck.plainText(t.id).length;
    } catch {
      length = 0;
    }
    return { id: t.id, from: 0, to: length };
  });
}

function LanguageDialog({ book, view, close }: Env & { close: () => void }) {
  const targets = proofTargets(book, view);
  const first = targets[0];
  let format;
  try {
    format = first ? book.deck.textFormat(first.id, first.from, first.to).run : undefined;
  } catch {
    format = undefined;
  }
  const list = languages();
  const [tag, setTag] = useState(format?.language ?? 'en-US');
  const [off, setOff] = useState(Boolean(format?.noProof));
  return (
    <RibbonDialog
      title="Language"
      close={close}
      className="sl-language-dialog"
      submit={() => {
        if (targets.length) {
          book.seal();
          run(
            book,
            targets.map((t) => ({
              type: 'formatText' as const,
              target: t.id,
              from: t.from,
              to: t.to,
              set: { language: tag, noProof: off },
            })),
          );
          book.seal();
        }
        close();
      }}
    >
      <label className="sl-language-list">
        <span>Mark selected text as:</span>
        <select size={11} value={tag} onChange={(e) => setTag(e.currentTarget.value)}>
          {list.map(([value, name]) => (
            <option key={value} value={value}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <p>The speller automatically uses dictionaries of the selected language, if available.</p>
      <label className="sl-pane-check">
        <input type="checkbox" checked={off} onChange={(e) => setOff(e.currentTarget.checked)} />
        Don&apos;t check spelling
      </label>
    </RibbonDialog>
  );
}

/** Set Proofing Language, in text's and a cell's right-click menus. */
export function proofingLanguageEntry(book: SlidesBook, view: SlidesView): MenuEntry {
  return {
    label: 'Set Proofing Language',
    icon: 'sinsert:language',
    run: () =>
      openDialog((close) => <LanguageDialog book={book} view={view} close={close} />, view.editor),
  };
}

/** Spelling › for the marked word at the caret, first in text's right-click menu. */
export function spellingEntries(book: SlidesBook, view: SlidesView): MenuEntry[] {
  loadDictionary();
  const editing = view.state.editing;
  if (!editing || proofing().hidden) return [];
  let body = '';
  try {
    body = book.deck.plainText(editing.id);
  } catch {
    return [];
  }
  const at = editing.focus;
  const mark = marks(body, editing.id).find((m) => at >= m.at && at <= m.at + m.word.length);
  if (!mark) return [];
  const replace = (text: string) => {
    book.seal();
    run(book, [
      {
        type: 'replaceText',
        target: editing.id,
        from: mark.at,
        to: mark.at + mark.word.length,
        text,
      },
    ]);
    book.seal();
    // Editing goes on after the word, as it does in PowerPoint.
    const end = mark.at + text.length;
    view.set({ editing: { id: editing.id, anchor: end, focus: end } });
    (view.host?.root.current ?? document)
      .querySelector<HTMLElement>('.sl-text-field')
      ?.focus({ preventScroll: true });
  };
  return [
    {
      label: 'Spelling',
      submenu: () => [
        ...suggestionsFor(mark.word).map((s) => ({ label: s, run: () => replace(s) })),
        { type: 'divider' as const },
        { label: 'Ignore Once', run: () => ignoreOnce(editing.id, mark.word) },
      ],
    },
    { type: 'divider' },
  ];
}
