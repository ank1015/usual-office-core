// The left sidebar's Assets tab (CANVAS-COMP-034), as Figma's Assets panel: a search, what waits
// to be published, and a card per component with a live preview. A click places an instance; a
// drag places it in the frame under the pointer, or as a new frame on empty canvas.

import type { Canvas, CatalogEntry, Op } from '@usual-office/core/canvas';
import { useMemo, useRef, useState } from 'react';

import { openDialog } from '../../editor/ribbon/hosts.tsx';
import { RibbonDialog } from '../../editor/ribbon/controls.tsx';
import type { MenuEntry } from '../../editor/ribbon/menu.tsx';
import { showToast } from '../../editor/toast.tsx';
import { editOf, toLocal } from '../edit/controller.ts';
import { CONTAINER_TAGS } from '../edit/transfer.ts';
import { stageCenter } from '../io/context.ts';
import {
  useCanvasComponents,
  useCanvasComponentsVersion,
  useCanvasLibraryState,
  useCanvasTokensVersion,
} from '../mirror.ts';
import { type CanvasSession, useCanvasView } from '../session.ts';
import { useContextMenu } from '../shell/ContextMenu.tsx';
import type { SlotProps } from '../slots.tsx';
import { toDesign } from '../stage/camera.ts';
import { stageOf } from '../stage/controller.ts';
import { frameAt, newId } from '../stage/frames.ts';
import { Check, DIALOG, IconButton, Section } from '../ui/index.ts';
import {
  behindTabs,
  libraryCards,
  pullAllOps,
  updateEverywhere,
  updateReport,
  type PublishedSnapshot,
} from './library.ts';
import {
  DELETE_CONFIRM,
  EMPTY,
  LOCKED,
  NEW_FRAME,
  type PlaceTarget,
  adoptAndPlaceOps,
  clickTarget,
  flowPlace,
  linked,
  lockedTarget,
  matching,
  placeOps,
} from './logic.ts';
import { openImport } from './ImportDialog.tsx';
import { ComponentPreview } from './Preview.tsx';
import {
  type LibraryTab,
  consumersOf,
  resyncLibraries,
  useLibraries,
  workbookOf,
} from './workbook.ts';
import './assets.css';

const selectViewing = (v: { mode: string }) => v.mode === 'viewing';

/** A short hash of a text, to key previews by the tab's token values. */
function hash(text: string): string {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (Math.imul(h, 31) + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/** The preview well's size in px. */
const WELL = { width: 100, height: 72 };

/** A component's template, or undefined. */
function templateOf(canvas: Canvas, component: string): string | undefined {
  try {
    return canvas.component(component).template;
  } catch {
    return undefined;
  }
}

/**
 * Applies a placing batch; a new frame is selected, and an instance placed in a frame that was
 * there is picked (the batch's first new element in it).
 */
function applyPlace(session: CanvasSession, ops: Op[], target: PlaceTarget, frame: string) {
  if (target.kind === 'new') {
    session.apply(ops, { select: [frame] });
    return;
  }
  const applied = session.apply(ops);
  const root = applied?.changes.find((c) => c.frame === target.frame)?.elements?.added[0];
  if (root) editOf(session).pick(target.frame, [root]);
}

/** Places an instance at a target, or says why it cannot. */
function place(session: CanvasSession, card: CatalogEntry, target: PlaceTarget) {
  if (lockedTarget(session.canvas, target)) {
    showToast(LOCKED, session.editor);
    return;
  }
  const frame = newId('f');
  const template = templateOf(session.canvas, card.id);
  applyPlace(
    session,
    placeOps(card.id, card.name, target, frame, session.canvas, template),
    target,
    frame,
  );
}

/**
 * Where a drop at a client point places: in the frame under it, at the pointer (centred there
 * when the component's root is out of flow, else at the drop line: before or after the element
 * under the pointer, or at the end of the container it is), or a new frame there.
 */
async function dropTarget(
  session: CanvasSession,
  client: { clientX: number; clientY: number },
): Promise<PlaceTarget | undefined> {
  const stage = stageOf(session);
  const element = stage.element;
  if (!element) return undefined;
  const r = element.getBoundingClientRect();
  if (
    client.clientX < r.left ||
    client.clientX > r.right ||
    client.clientY < r.top ||
    client.clientY > r.bottom
  )
    return undefined;
  const p = toDesign(session.view.camera, stage.toStage(client));
  const frame = frameAt(session, p, { locked: true });
  if (!frame) return { kind: 'new', page: session.view.page, at: { x: p.x, y: p.y } };
  const at = toLocal(frame, p);
  const edit = editOf(session);
  const hit = await edit
    .bus(frame.id)
    .request('uo:hit', { ...at, mode: 'move', picked: [] })
    .catch(() => null);
  if (!hit) return { kind: 'frame', frame: frame.id, at };
  // Inside an instance, the drop goes beside the outermost instance around it.
  const canvas = session.canvas;
  const chain = [hit.id, ...edit.ancestors(frame.id, hit.id)];
  const isInstance = (id: string) => {
    try {
      return canvas.element(frame.id, id).attributes.some((a) => a.name === 'data-uo-instance');
    } catch {
      return false;
    }
  };
  const instance = chain.findLast(isInstance);
  if (instance !== undefined) {
    const located = await edit.bus(frame.id).request('uo:locate', { elements: [instance] });
    const rect = located?.[0]?.rect;
    if (rect)
      return {
        kind: 'frame',
        frame: frame.id,
        at,
        to: flowPlace({ id: instance, rect }, at, false),
      };
  }
  const tag = (() => {
    try {
      return canvas.element(frame.id, hit.id).tag;
    } catch {
      return '';
    }
  })();
  const body = tag === 'html' || tag === 'body';
  return {
    kind: 'frame',
    frame: frame.id,
    at,
    ...(!body && { to: flowPlace(hit, at, CONTAINER_TAGS.has(tag)) }),
  };
}

/** A card: an own component, or a library tab's snapshot this tab does not use yet. */
type CardItem = {
  id: string;
  name: string;
  description: string;
  /** Wears the book mark. */
  book: boolean;
  /** The canvas whose preview sheet shows it, and what asks for a new one. */
  canvas: Canvas;
  keyed: string;
  place: (target: PlaceTarget) => void;
};

function Card({
  session,
  card,
  renaming,
  setRenaming,
  openMenu,
}: {
  session: CanvasSession;
  card: CardItem;
  renaming: boolean;
  setRenaming: (id: string | undefined) => void;
  openMenu: (at: { clientX: number; clientY: number }) => void;
}) {
  const more = useRef<HTMLButtonElement>(null);
  const [ghost, setGhost] = useState<{ x: number; y: number }>();

  const press = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || renaming || session.viewing) return;
    if ((e.target as HTMLElement).closest('button')) return;
    const x0 = e.clientX;
    const y0 = e.clientY;
    let dragging = false;
    const move = (m: PointerEvent) => {
      if (!dragging && Math.hypot(m.clientX - x0, m.clientY - y0) < 4) return;
      dragging = true;
      setGhost({ x: m.clientX, y: m.clientY });
    };
    const up = (u: PointerEvent) => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      setGhost(undefined);
      if (!dragging) {
        card.place(clickTarget(session.view, stageCenter(session)));
        return;
      }
      void dropTarget(session, u).then((target) => target && card.place(target));
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
  };

  return (
    <div
      className="as-card"
      role="listitem"
      aria-label={card.name}
      title={card.description || card.name}
      onPointerDown={press}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        openMenu(e);
      }}
    >
      <ComponentPreview canvas={card.canvas} component={card.id} keyed={card.keyed} well={WELL} />
      <span className="as-card-foot">
        {card.book ? (
          <span className="as-book" aria-label="From a library" title="From a library" />
        ) : null}
        {renaming ? (
          <input
            className="cv-rename"
            aria-label="Component name"
            defaultValue={card.name}
            autoFocus
            onFocus={(e) => e.currentTarget.select()}
            onPointerDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape') setRenaming(undefined);
            }}
            onBlur={(e) => {
              const name = e.currentTarget.value.trim();
              setRenaming(undefined);
              if (name && name !== card.name)
                session.apply({ type: 'updateComponent', component: card.id, name });
            }}
          />
        ) : (
          <span className="as-card-name">{card.name}</span>
        )}
        <IconButton
          ref={more}
          className="as-more"
          icon={<MoreGlyph />}
          label={`${card.name} options`}
          onClick={() => {
            const r = more.current?.getBoundingClientRect();
            if (r) openMenu({ clientX: r.left, clientY: r.bottom });
          }}
        />
      </span>
      {ghost ? (
        <span
          className="as-ghost"
          style={{ left: ghost.x + 8, top: ghost.y + 8, width: NEW_FRAME.width / 8 }}
          aria-hidden="true"
        >
          {card.name}
        </span>
      ) : null}
    </div>
  );
}

function MoreGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">
      <circle cx="3.5" cy="8" r="1.1" />
      <circle cx="8" cy="8" r="1.1" />
      <circle cx="12.5" cy="8" r="1.1" />
    </svg>
  );
}

function confirmDelete(session: CanvasSession, card: CatalogEntry) {
  openDialog(
    (close) => (
      <RibbonDialog
        title="Delete Component"
        className={`${DIALOG} as-dialog`}
        close={close}
        action="Delete"
        submit={() => {
          close();
          session.apply({ type: 'deleteComponent', component: card.id });
        }}
      >
        <p className="as-dialog-text">{DELETE_CONFIRM}</p>
      </RibbonDialog>
    ),
    session.editor,
  );
}

/** Go to Main: shows the main's page, selects its frame and picks the main. */
function goToMain(session: CanvasSession, card: CatalogEntry) {
  const main = card.main;
  if (!main) return;
  const frame = session.canvas.frames().find((f) => f.id === main.frame);
  if (!frame) return;
  if (frame.page !== session.view.page) session.showPage(frame.page);
  session.pick({ frame: main.frame, elements: [main.element] });
  stageOf(session).flyTo(frame);
}

/** Publish: the checklist of what would change, Publish and Stop sharing (CANVAS-COMP-034). */
function openPublish(session: CanvasSession) {
  openDialog((close) => <PublishDialog session={session} close={close} />, session.editor);
}

const CHANGE_LABEL = { new: 'New', changed: 'Changed', unchanged: 'Published', removed: 'Removed' };

function PublishDialog({ session, close }: { session: CanvasSession; close: () => void }) {
  const { canvas } = session;
  const entries = canvas.publishPreview();
  const open = entries.filter((e) => e.change === 'new' || e.change === 'changed');
  const [chosen, setChosen] = useState(() => new Set(open.map((e) => e.component)));
  const shared = canvas.publication() !== null;
  const all = open.every((e) => chosen.has(e.component));
  return (
    <RibbonDialog
      title="Publish Library"
      className={`${DIALOG} as-dialog as-publish`}
      close={close}
      action="Publish"
      disabled={
        session.viewing || (chosen.size === 0 && !entries.some((e) => e.change === 'removed'))
      }
      buttons={
        shared ? (
          <button
            type="button"
            disabled={session.viewing}
            onClick={() => {
              close();
              session.apply({ type: 'unpublishLibrary' });
            }}
          >
            Stop sharing
          </button>
        ) : null
      }
      submit={() => {
        close();
        session.apply(
          all ? { type: 'publishLibrary' } : { type: 'publishLibrary', components: [...chosen] },
        );
      }}
    >
      <ul className="as-publish-list" aria-label="Components to publish">
        {entries.map((e) => {
          const pending = e.change === 'new' || e.change === 'changed';
          return (
            <li key={e.component}>
              <Check
                label={e.name}
                checked={pending ? chosen.has(e.component) : e.change === 'unchanged'}
                disabled={!pending}
                onChange={(on) =>
                  setChosen((before) => {
                    const next = new Set(before);
                    if (on) next.add(e.component);
                    else next.delete(e.component);
                    return next;
                  })
                }
              />
              <span className="as-publish-change">{CHANGE_LABEL[e.change]}</span>
            </li>
          );
        })}
      </ul>
    </RibbonDialog>
  );
}

/** Go to the library tab a card comes from. */
function openLibraryTab(session: CanvasSession, tab: string) {
  const workbook = workbookOf(session);
  if (workbook) session.navigate({ page: 'doc', book: workbook.book, id: tab });
}

export function AssetsTab({ session }: SlotProps) {
  // Domain mirror subscriptions instead of global `v.generation` (zero re-render on unrelated edits).
  const components = useCanvasComponents(session);
  const libraryState = useCanvasLibraryState(session);
  const componentsVersion = useCanvasComponentsVersion(session);
  const tokensVersion = useCanvasTokensVersion(session);
  // Viewing turns the editing controls off.
  const viewing = useCanvasView(session, selectViewing);
  const libraries = useLibraries(session);
  const { canvas } = session;
  const [query, setQuery] = useState('');
  const [renaming, setRenaming] = useState<string>();
  const [updating, setUpdating] = useState(false);
  const menu = useContextMenu();
  const own = useMemo(
    () =>
      [...components].toSorted((a, b) =>
        a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
      ),
    [components],
  );
  const cards = matching(own, query);
  const waiting = useMemo(
    () => (componentsVersion >= 0 ? session.mirror.publishPreview().length : 0),
    [session.mirror, componentsVersion],
  );
  const updates = useMemo(
    () => libraryState.libraryUpdates.filter((u) => 'component' in u),
    [libraryState.libraryUpdates],
  );
  const publication = libraryState.publication;
  const consumers = consumersOf(session);
  const behind = behindTabs(publication, consumers);
  const workbook = workbookOf(session);
  const tokens = useMemo(
    () => (tokensVersion >= 0 ? hash(canvas.tokensCss()) : ''),
    [canvas, tokensVersion],
  );
  const off = viewing;

  const ownItem = (card: CatalogEntry): CardItem => ({
    id: card.id,
    name: card.name,
    description: card.description,
    book: linked(card),
    canvas,
    keyed: `${card.rev}:${tokens}`,
    place: (target) => place(session, card, target),
  });

  const cardMenu = (card: CatalogEntry): MenuEntry[] => {
    const isLinked = linked(card);
    const library = card.source?.kind === 'library' ? (card.source as { tab: string }).tab : '';
    return [
      {
        label: 'Insert Instance',
        disabled: off,
        run: () => place(session, card, clickTarget(session.view, stageCenter(session))),
      },
      {
        label: 'Rename',
        disabled: off || isLinked,
        run: () => setRenaming(card.id),
      },
      isLinked
        ? {
            label: 'Open Library Tab',
            disabled: !libraries.some((l) => l.tab === library),
            run: () => openLibraryTab(session, library),
          }
        : { label: 'Go to Main', disabled: !card.main, run: () => goToMain(session, card) },
      { type: 'divider' },
      {
        label: 'Publish to Library…',
        disabled: off || isLinked,
        run: () => openPublish(session),
      },
      ...(isLinked
        ? [
            {
              label: 'Pull Update',
              disabled: off || !updates.some((u) => u.component === card.id),
              run: () => session.apply({ type: 'pullLibrary', library, components: [card.id] }),
            },
          ]
        : []),
      {
        label: 'Detach All Instances',
        disabled: off || card.usage.instances === 0,
        run: () => session.apply({ type: 'detachAllInstances', component: card.id }),
      },
      { type: 'divider' },
      { label: 'Delete Component', disabled: off, run: () => confirmDelete(session, card) },
    ];
  };

  const libraryItem = (library: LibraryTab, snap: PublishedSnapshot): CardItem => ({
    id: snap.id,
    name: snap.name,
    description: snap.description,
    book: true,
    canvas: library.canvas,
    keyed: `${library.publication.version}:${snap.version}`,
    place: (target) => {
      if (lockedTarget(canvas, target)) {
        showToast(LOCKED, session.editor);
        return;
      }
      const frame = newId('f');
      applyPlace(
        session,
        adoptAndPlaceOps(library.tab, snap.id, snap.name, target, frame, canvas, snap.template),
        target,
        frame,
      );
    },
  });

  const libraryMenu = (library: LibraryTab, item: CardItem): MenuEntry[] => [
    {
      label: 'Insert Instance',
      disabled: off,
      run: () => item.place(clickTarget(session.view, stageCenter(session))),
    },
    { label: 'Open Library Tab', run: () => openLibraryTab(session, library.tab) },
  ];

  const updateAll = () => {
    const ops = pullAllOps(canvas);
    if (ops.length) session.apply(ops);
  };

  const updateEverywhereNow = () => {
    if (!workbook) return;
    const name = workbook.docs.find((d) => d.id === workbook.tab)?.name ?? '';
    setUpdating(true);
    void updateEverywhere(session, { tab: workbook.tab, name }, consumers)
      .then((reports) => {
        showToast(updateReport(reports), session.editor);
        resyncLibraries(session);
      })
      .finally(() => setUpdating(false));
  };

  const sections = libraries.map((library) => ({
    library,
    items: matching(
      libraryCards(canvas, library).map((snap) => libraryItem(library, snap)),
      query,
    ),
  }));

  return (
    <div className="as-tab">
      <div className="as-search">
        <label className="cv-ui-field">
          <span className="cv-ui-field-label">
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <circle cx="7" cy="7" r="4" fill="none" stroke="currentColor" />
              <path d="M10 10l3.5 3.5" stroke="currentColor" strokeLinecap="round" />
            </svg>
          </span>
          <input
            type="search"
            aria-label="Search assets"
            placeholder="Search assets"
            value={query}
            onChange={(e) => setQuery(e.currentTarget.value)}
          />
        </label>
      </div>
      {waiting > 0 ? (
        <div className="as-waiting">
          <span>{waiting === 1 ? '1 unpublished change' : `${waiting} unpublished changes`}</span>
          <button
            type="button"
            className="as-link-button"
            disabled={off}
            onClick={() => openPublish(session)}
          >
            Publish
          </button>
        </div>
      ) : null}
      {updates.length > 0 ? (
        <div className="as-waiting">
          <span>
            {updates.length === 1 ? '1 library update' : `${updates.length} library updates`}
          </span>
          <button type="button" className="as-link-button" disabled={off} onClick={updateAll}>
            Update all
          </button>
        </div>
      ) : null}
      {behind.length > 0 ? (
        <div className="as-waiting">
          <span>
            {behind.length === 1
              ? '1 tab is on an older version'
              : `${behind.length} tabs are on an older version`}
          </span>
          <button
            type="button"
            className="as-link-button"
            disabled={off || updating}
            onClick={updateEverywhereNow}
          >
            Update everywhere
          </button>
        </div>
      ) : null}
      {own.length === 0 ? (
        <p className="as-empty">{EMPTY}</p>
      ) : (
        <Section title="Components">
          <div className="as-grid" role="list" aria-label="Components">
            {cards.map((card) => (
              <Card
                key={card.id}
                session={session}
                card={ownItem(card)}
                renaming={renaming === card.id}
                setRenaming={setRenaming}
                openMenu={(at) => menu.open(at, cardMenu(card))}
              />
            ))}
          </div>
        </Section>
      )}
      {sections.map(({ library, items }) =>
        items.length ? (
          <Section key={library.tab} title={library.name}>
            <div className="as-grid" role="list" aria-label={library.name}>
              {items.map((item) => (
                <Card
                  key={item.id}
                  session={session}
                  card={item}
                  renaming={false}
                  setRenaming={setRenaming}
                  openMenu={(at) => menu.open(at, libraryMenu(library, item))}
                />
              ))}
            </div>
          </Section>
        ) : null,
      )}
      <div className="as-foot">
        <button
          type="button"
          className="as-link-button"
          disabled={off}
          onClick={() => openImport(session)}
        >
          Import from another workbook…
        </button>
      </div>
      {menu.element}
    </div>
  );
}
