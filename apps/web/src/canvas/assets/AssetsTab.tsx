// The left sidebar's Assets tab (CANVAS-COMP-034), as Figma's Assets panel: a search, what waits
// to be published, and a card per component with a live preview. A click places an instance; a
// drag places it in the frame under the pointer, or as a new frame on empty canvas.

import type { CatalogEntry } from '@usual-office/core/canvas';
import { useEffect, useRef, useState } from 'react';

import { openDialog } from '../../editor/ribbon/hosts.tsx';
import { RibbonDialog } from '../../editor/ribbon/controls.tsx';
import type { MenuEntry } from '../../editor/ribbon/menu.tsx';
import { showToast } from '../../editor/toast.tsx';
import { exportSource, stageCenter } from '../io/context.ts';
import { snapshotFrame, type Snapshot } from '../io/frameImage.ts';
import { type CanvasSession, useCanvasView } from '../session.ts';
import { useContextMenu } from '../shell/ContextMenu.tsx';
import type { SlotProps } from '../slots.tsx';
import { toDesign } from '../stage/camera.ts';
import { stageOf } from '../stage/controller.ts';
import { frameAt, newId } from '../stage/frames.ts';
import { IconButton, Section } from '../ui/index.ts';
import {
  DELETE_CONFIRM,
  EMPTY,
  LOCKED,
  NEW_FRAME,
  type PlaceTarget,
  clickTarget,
  linked,
  lockedTarget,
  matching,
  ownCards,
  placeOps,
  unpublishedCount,
} from './logic.ts';
import './assets.css';

/** A short hash of a text, to key previews by the tab's token values. */
function hash(text: string): string {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (Math.imul(h, 31) + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/** The preview well's size in px. */
const WELL = { width: 100, height: 72 };

/** Places an instance at a target, or says why it cannot. */
function place(session: CanvasSession, card: CatalogEntry, target: PlaceTarget) {
  if (lockedTarget(session.canvas, target)) {
    showToast(LOCKED);
    return;
  }
  const frame = newId('f');
  session.apply(
    placeOps(card.id, card.name, target, frame),
    target.kind === 'new' ? { select: [frame] } : {},
  );
}

/** Where a drop at a client point places: the frame under it, or a new frame there. */
function dropTarget(
  session: CanvasSession,
  client: { clientX: number; clientY: number },
): PlaceTarget | undefined {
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
  if (frame) return { kind: 'frame', frame: frame.id };
  return { kind: 'new', page: session.view.page, at: { x: p.x, y: p.y } };
}

/** The main element's picture: its frame's document, shown at the element's box. */
function usePreview(session: CanvasSession, card: CatalogEntry, key: string) {
  const [shot, setShot] = useState<Snapshot>();
  const frame = card.main?.frame;
  const element = card.main?.element;
  useEffect(() => {
    // `key` (the component's revision and the token values) asks for a new picture.
    if (frame === undefined || element === undefined || key === '') return;
    let alive = true;
    const timer = setTimeout(() => {
      void snapshotFrame(exportSource(session), frame, { element }).then(
        (s) => alive && setShot(s),
        () => undefined,
      );
    }, 50);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [session, frame, element, key]);
  return frame === undefined ? undefined : shot;
}

function Preview({
  session,
  card,
  keyed,
}: {
  session: CanvasSession;
  card: CatalogEntry;
  keyed: string;
}) {
  const shot = usePreview(session, card, keyed);
  const rect = shot?.rect;
  if (!shot || !rect || !rect.width || !rect.height)
    return <span className="as-well" data-empty="" aria-hidden="true" />;
  const scale = Math.min(1, (WELL.width - 12) / rect.width, (WELL.height - 12) / rect.height);
  const left = (WELL.width - rect.width * scale) / 2 - rect.x * scale;
  const top = (WELL.height - rect.height * scale) / 2 - rect.y * scale;
  return (
    <span className="as-well" aria-hidden="true">
      <iframe
        title=""
        tabIndex={-1}
        sandbox=""
        srcDoc={shot.html}
        style={{
          width: shot.width,
          height: shot.height,
          transform: `translate(${left}px, ${top}px) scale(${scale})`,
          // Only the element: its neighbours in the frame are cut away.
          clipPath: `inset(${rect.y}px ${shot.width - rect.x - rect.width}px ${shot.height - rect.y - rect.height}px ${rect.x}px)`,
        }}
      />
    </span>
  );
}

function Card({
  session,
  card,
  keyed,
  renaming,
  setRenaming,
  openMenu,
}: {
  session: CanvasSession;
  card: CatalogEntry;
  keyed: string;
  renaming: boolean;
  setRenaming: (id: string | undefined) => void;
  openMenu: (at: { clientX: number; clientY: number }, card: CatalogEntry) => void;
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
        place(session, card, clickTarget(session.view, stageCenter(session)));
        return;
      }
      const target = dropTarget(session, u);
      if (target) place(session, card, target);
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
        openMenu(e, card);
      }}
    >
      <Preview session={session} card={card} keyed={keyed} />
      <span className="as-card-foot">
        {linked(card) ? (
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
            if (r) openMenu({ clientX: r.left, clientY: r.bottom }, card);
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
  openDialog((close) => (
    <RibbonDialog
      title="Delete Component"
      className="as-dialog"
      close={close}
      action="Delete"
      submit={() => {
        close();
        session.apply({ type: 'deleteComponent', component: card.id });
      }}
    >
      <p className="as-dialog-text">{DELETE_CONFIRM}</p>
    </RibbonDialog>
  ));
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

export function AssetsTab({ session }: SlotProps) {
  useCanvasView(session, (v) => v.revision);
  const { canvas } = session;
  const [query, setQuery] = useState('');
  const [renaming, setRenaming] = useState<string>();
  const menu = useContextMenu();
  const own = ownCards(canvas);
  const cards = matching(own, query);
  const waiting = unpublishedCount(canvas);
  const tokens = hash(canvas.tokensCss());

  const cardMenu = (card: CatalogEntry): MenuEntry[] => {
    const isLinked = linked(card);
    const off = session.viewing;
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
        ? { label: 'Open Library Tab', disabled: true }
        : { label: 'Go to Main', disabled: !card.main, run: () => goToMain(session, card) },
      { type: 'divider' },
      {
        label: 'Publish to Library…',
        disabled: off || isLinked,
        run: () => session.apply({ type: 'publishLibrary', components: [card.id] }),
      },
      ...(isLinked && card.source?.kind === 'library'
        ? [
            {
              label: 'Pull Update',
              disabled: off,
              run: () =>
                session.apply({
                  type: 'pullLibrary',
                  library: (card.source as { tab: string }).tab,
                  components: [card.id],
                }),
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
            disabled={session.viewing}
            onClick={() => session.apply({ type: 'publishLibrary' })}
          >
            Publish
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
                card={card}
                keyed={`${card.rev}:${tokens}`}
                renaming={renaming === card.id}
                setRenaming={setRenaming}
                openMenu={(at, c) => menu.open(at, cardMenu(c))}
              />
            ))}
          </div>
        </Section>
      )}
      {menu.element}
    </div>
  );
}
