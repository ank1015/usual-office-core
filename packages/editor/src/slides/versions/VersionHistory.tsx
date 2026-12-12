// Version history (SLIDES-TAB-002), as PowerPoint for the web's (`193-version-history.png`): in
// place of the editor, Back to document, the version shown and Save a Copy above its slides,
// and the Version History pane with the current version and the ones the backend kept
// (`Session.versions`), each with ⋯ › Download. A version is only looked at; Save a Copy adds it
// as a new tab.
import { Deck } from '@usual-office/core/slides';
import type { Session } from '@usual-office/session';
import { type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { Icon } from '../../editor/ribbon/Icon.tsx';
import { Dropdown, MenuEntries, useDropdown } from '../../editor/ribbon/menu.tsx';
import { getFileStatus } from '../../editor/fileInfo.ts';
import { showToast } from '../../editor/toast.tsx';
import { useEditorInstance, useNavigate } from '../../host.tsx';
import { addSlides } from '../../workbook/tabOps.ts';
import type { Version } from '../../workbook/versions.ts';
import { useRepaint } from '../hooks.ts';
import { downloadPowerPoint } from '../newSlides.ts';
import { SlidesEditor } from '../SlidesEditor.tsx';
import type { SlidesBook } from '../slidesBook.ts';
import type { SlidesView } from '../view.ts';
import { SlideCanvas } from '../views/SlideCanvas.tsx';
import { useHistoryShown } from './history.ts';
import './versions.css';

const THUMB = 180;
const CURRENT = 'current';

const day = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);

/** PowerPoint's times: minutes or hours ago today, then "Yesterday, 9:45 PM", then the date. */
export function whenLabel(at: number, now = Date.now()): string {
  const minutes = Math.floor((now - at) / 60_000);
  const time = new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const days = Math.round((day(now) - day(at)) / 86_400_000);
  if (days === 0) {
    if (minutes < 1) return 'A few seconds ago';
    if (minutes < 60) return minutes === 1 ? '1 minute ago' : `${minutes} minutes ago`;
    const hours = Math.floor(minutes / 60);
    return hours === 1 ? '1 hour ago' : `${hours} hours ago`;
  }
  if (days === 1) return `Yesterday, ${time}`;
  const date = new Date(at).toLocaleDateString(undefined, { month: 'long', day: 'numeric' });
  return `${date}, ${time}`;
}

function bytesOf(deck: Deck): Map<string, Uint8Array> {
  const out = new Map<string, Uint8Array>();
  for (const { id } of deck.assets()) {
    const bytes = deck.assetBytes(id);
    if (bytes) out.set(id, bytes);
  }
  return out;
}

/** A version's assets' bytes, by their IDs in its deck: from the workbook's store, else its
 * backend's. */
async function versionAssets(session: Session, version: Version) {
  const bytes = new Map<string, Uint8Array>();
  await Promise.all(
    (version.assets ?? []).map(async ({ id, asset }) => {
      const kept = await session.readAsset(asset).catch(() => undefined);
      if (kept) bytes.set(id, kept);
    }),
  );
  return bytes;
}

/** An earlier version's deck, with its pictures, while it is shown. */
function useVersionDeck(session: Session, version: Version | undefined): Deck | undefined {
  const [deck, setDeck] = useState<Deck>();
  const editor = useEditorInstance();
  useEffect(() => {
    if (!version) return undefined;
    let live = true;
    let opened: Deck | undefined;
    void versionAssets(session, version)
      .then((assets) => {
        if (!live) return;
        opened = Deck.fromJson(version.json, assets);
        setDeck(opened);
      })
      .catch(() => showToast('This version could not be opened.', editor));
    return () => {
      live = false;
      setDeck(undefined);
      opened?.free();
    };
  }, [session, version, editor]);
  return deck;
}

/** The tab's editor, or version history in its place. */
export function SlidesBody({
  book,
  view,
  file,
  focusRef,
}: {
  book: SlidesBook;
  view: SlidesView;
  file: { id: string; book: string; name: string; updatedAt: number };
  focusRef: RefObject<() => void>;
}) {
  const history = useHistoryShown(book);
  if (history && book.workbook.keepsVersions)
    return <VersionHistory book={book} file={file} close={() => book.setHistory(false)} />;
  return <SlidesEditor book={book} view={view} focusRef={focusRef} />;
}

export function VersionHistory({
  book,
  file,
  close,
}: {
  book: SlidesBook;
  file: { id: string; book: string; name: string; updatedAt: number };
  close: () => void;
}) {
  const navigate = useNavigate();
  const [chosen, setChosen] = useState<string>();
  const versions = book.versions;
  const version = versions.find((v) => v.id === chosen);
  const old = useVersionDeck(book.workbook, version);
  const deck = chosen === CURRENT ? book.deck : old;
  const menu = useDropdown();
  const [menuFor, setMenuFor] = useState<string>();

  const rows = [
    // The current version is as it was last saved.
    { id: CURRENT, at: getFileStatus(file.id)?.updatedAt ?? file.updatedAt },
    ...versions.map((v) => ({ id: v.id, at: v.at })),
  ];
  const chosenRow = rows.find((r) => r.id === chosen);

  async function saveCopy() {
    if (!deck) return;
    try {
      const tab = await addSlides(
        book.workbook,
        deck.toJson({ assetData: false }),
        bytesOf(deck),
        file.name,
      );
      navigate({ page: 'doc', book: book.workbook.id, id: tab.id });
    } catch {
      showToast('The copy could not be saved.', book.editor);
    }
  }

  async function download(id: string) {
    if (id === CURRENT) {
      await downloadPowerPoint(book.deck, file.name);
      return;
    }
    const v = versions.find((x) => x.id === id);
    if (!v) return;
    try {
      const assets = await versionAssets(book.workbook, v);
      using copy = Deck.fromJson(v.json, assets);
      await downloadPowerPoint(copy, file.name);
    } catch {
      showToast('This version could not be downloaded.', book.editor);
    }
  }

  return (
    <div className="sl-versions">
      <div className="sl-versions-bar">
        <button type="button" className="sl-versions-back" onClick={close}>
          <Icon icon="layout:back" size={16} />
          <span>Back to document</span>
        </button>
        {chosenRow && (
          <div className="sl-versions-shown">
            <strong>{whenLabel(chosenRow.at)}</strong>
            <button type="button" disabled={!deck} onClick={() => void saveCopy()}>
              Save a Copy
            </button>
          </div>
        )}
      </div>
      <div className="sl-versions-main">
        {deck ? (
          <VersionDeck deck={deck} key={chosen} />
        ) : chosen ? null : (
          <p className="sl-versions-empty">Select a version from the Version History pane.</p>
        )}
      </div>
      <aside className="sl-versions-pane" aria-label="Version History">
        <h2>Version History</h2>
        <ul role="listbox" aria-label="Versions">
          {rows.map((row) => (
            <li
              key={row.id}
              role="option"
              aria-selected={row.id === chosen}
              tabIndex={row.id === chosen || (!chosen && row.id === CURRENT) ? 0 : -1}
              onClick={() => setChosen(row.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') setChosen(row.id);
              }}
            >
              <span className="sl-versions-time">{whenLabel(row.at)}</span>
              {row.id === CURRENT && <span className="sl-versions-current">Current Version</span>}
              <span className="sl-versions-who">You</span>
              <button
                type="button"
                className="sl-versions-more"
                aria-label="More options"
                onClick={(e) => {
                  e.stopPropagation();
                  setMenuFor(row.id);
                  const at = e.currentTarget.getBoundingClientRect();
                  menu.show({ getBoundingClientRect: () => at });
                }}
              >
                ⋯
              </button>
            </li>
          ))}
        </ul>
      </aside>
      <Dropdown state={menu} label="Version">
        {() => (
          <MenuEntries
            entries={[
              {
                label: 'Download',
                run: () => {
                  if (menuFor) void download(menuFor);
                },
              },
            ]}
          />
        )}
      </Dropdown>
    </div>
  );
}

/** A version's slides, only to look at: its thumbnails, the slide chosen, its notes. */
function VersionDeck({ deck }: { deck: Deck }) {
  const repaint = useRepaint();
  const summary = useMemo(() => deck.summary(), [deck]);
  const holder = useMemo(() => ({ deck }), [deck]);
  const [shown, setShown] = useState(summary.slides[0]?.id);
  const [notes, setNotes] = useState(false);
  const area = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return undefined;
    const fit = () => {
      const pad = 16;
      const w = el.clientWidth - pad * 2;
      const h = el.clientHeight - pad * 2;
      const scale = Math.max(0, Math.min(w / summary.width, h / summary.height));
      setBox({ width: summary.width * scale, height: summary.height * scale });
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [summary.width, summary.height]);
  const index = summary.slides.findIndex((s) => s.id === shown);
  const thumbHeight = (THUMB * summary.height) / summary.width;
  let notesText = '';
  try {
    notesText = shown ? deck.plainText(`${shown}:notes`) : '';
  } catch {
    notesText = '';
  }
  return (
    <div className="sl-versions-deck">
      <div className="sl-versions-thumbs" role="listbox" aria-label="Slides">
        {summary.slides.map((s, i) => (
          <div
            key={s.id}
            role="option"
            aria-selected={s.id === shown}
            aria-label={`Slide ${i + 1}`}
            className="sl-versions-thumb"
            onClick={() => setShown(s.id)}
          >
            <span>{i + 1}</span>
            <SlideCanvas
              book={holder}
              slide={s.id}
              width={THUMB}
              height={thumbHeight}
              version={s.revision}
              repaint={repaint}
            />
          </div>
        ))}
      </div>
      <div className="sl-versions-stage">
        <div ref={area} className="sl-versions-slide">
          {shown && box.width > 0 && (
            <SlideCanvas
              book={holder}
              slide={shown}
              width={box.width}
              height={box.height}
              version={summary.slides[index]?.revision ?? 0}
              repaint={repaint}
              label="Slide"
            />
          )}
        </div>
        {notes && <div className="sl-versions-notes">{notesText}</div>}
        <div className="sl-versions-status">
          <span>
            Slide {index + 1} of {summary.slides.length}
          </span>
          <button type="button" aria-pressed={notes} onClick={() => setNotes(!notes)}>
            <Icon icon="slides:notes" size={16} />
            <span>Notes</span>
          </button>
        </div>
      </div>
    </div>
  );
}
