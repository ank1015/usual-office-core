// The prototype player (CANVAS-PROTO-013 to -019): screens are live iframes of their frames'
// render forms, each running the player's frame runtime (`protoRuntimeSlot()`), which reports
// triggers as `uo:proto-action`. `PlayerController` keeps the history stack, the overlays and
// the transitions; this draws them.
//
// Over the editor (`onClose` set), Escape with nothing else to close exits. In the present
// window (`history`), each screen is an entry of the history its host gives.

import {
  type CSSProperties,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { createPortal } from 'react-dom';

import type { CanvasSession } from '../session.ts';
import { presentAddress } from '../io/context.ts';
import { type Entry, PlayerController, frameInfo, renderScreen } from './controller.ts';
import { Glyph } from './glyphs.tsx';
import { PlayerPicker } from './PlayerPicker.tsx';
import {
  SCALINGS,
  SCALING_LABELS,
  type PlayerHistory,
  type Scaling,
  type ScreenLayout,
  jumpTargets,
  pagerPlace,
  screenBox,
  transitionFrames,
} from './playerRules.ts';
import { PlayerComments, type ShownScreen } from '../comments/PlayerComments.tsx';
import './player.css';
import { openLink, usePortalRoot } from '../../host.tsx';

type ScreenProps = {
  controller: PlayerController;
  entry: Entry;
  layout: ScreenLayout;
  style: CSSProperties;
};

/** One screen: its iframe, drawn at its layout's scale. */
function Screen({ controller, entry, layout, style }: ScreenProps) {
  const [html, setHtml] = useState<string>();
  const { session } = controller;
  useEffect(() => {
    let alive = true;
    void renderScreen(session, entry.frame).then(
      (rendered) => alive && setHtml(rendered),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [session, entry.frame]);

  // A slow screen holds a navigation for 2 s at most.
  useEffect(() => {
    const timer = setTimeout(() => controller.readyAnyway(entry.key), 2000);
    return () => clearTimeout(timer);
  }, [controller, entry.key]);

  return (
    <div
      className="proto-screen"
      ref={(el) => controller.setWrapper(entry.key, el)}
      style={{ ...style, width: layout.width * layout.scale, height: layout.height * layout.scale }}
      data-frame={entry.frame}
    >
      {html ? (
        <iframe
          ref={(el) => controller.setFrame(entry.key, el)}
          title={frameInfo(session, entry.frame)?.name ?? 'Screen'}
          sandbox="allow-scripts"
          srcDoc={html}
          onLoad={() => controller.loaded(entry.key)}
          style={{
            width: layout.width,
            height: layout.height,
            transform: layout.scale === 1 ? undefined : `scale(${layout.scale})`,
          }}
        />
      ) : null}
    </div>
  );
}

function Toolbar({ controller }: { controller: PlayerController }) {
  const state = useSyncExternalStore(controller.subscribe, controller.getState);
  const { session, onClose } = controller;
  const windowed = controller.history !== undefined;
  const current = (state.stack.at(-1) as Entry).frame;
  const pager = pagerPlace(session.canvas, current);
  const groups = jumpTargets(session.canvas);
  const listed = groups.some((g) => g.frames.some((f) => f.id === current));
  return (
    <div className="proto-toolbar" role="toolbar" aria-label="Player">
      <div className="proto-group">
        <button
          type="button"
          className="proto-button"
          aria-label="Back"
          title="Back"
          disabled={state.stack.length < 2 && !state.overlays.length}
          onClick={() => controller.playerBack()}
        >
          <Glyph name="arrowLeft" />
        </button>
        <button
          type="button"
          className="proto-button"
          aria-label="Restart"
          title="Restart"
          onClick={() => controller.restart()}
        >
          <Glyph name="restart" />
        </button>
      </div>
      <div className="proto-group proto-pager">
        {pager ? (
          <>
            <button
              type="button"
              className="proto-button"
              aria-label="Previous Frame"
              disabled={!pager.prev}
              onClick={() => pager.prev && controller.navigate(pager.prev)}
            >
              <Glyph name="back" />
            </button>
            <span className="proto-count" aria-label="Frame of page">
              {pager.index} / {pager.total}
            </span>
            <button
              type="button"
              className="proto-button"
              aria-label="Next Frame"
              disabled={!pager.next}
              onClick={() => pager.next && controller.navigate(pager.next)}
            >
              <Glyph name="forward" />
            </button>
          </>
        ) : null}
        <PlayerPicker
          label="Go to Frame"
          value={current}
          text={frameInfo(session, current)?.name ?? current}
          groups={[
            ...(listed
              ? []
              : [
                  {
                    options: [
                      { value: current, label: frameInfo(session, current)?.name ?? current },
                    ],
                  },
                ]),
            ...groups.map((group) => ({
              label: group.page.name,
              options: group.frames.map((frame) => ({ value: frame.id, label: frame.name })),
            })),
          ]}
          onChoose={(frame) => controller.navigate(frame)}
        />
      </div>
      <div className="proto-group">
        <button
          type="button"
          className="proto-button"
          aria-label="Comment"
          title="Comment"
          aria-pressed={state.commenting}
          onClick={() => controller.setCommenting(!state.commenting)}
        >
          <Glyph name="comment" />
        </button>
        <button
          type="button"
          className="proto-button"
          aria-label="Hotspots"
          title="Hotspots"
          onClick={() => controller.flash()}
        >
          <Glyph name="hotspots" />
        </button>
        <PlayerPicker
          label="Scaling"
          value={state.scaling}
          text={SCALING_LABELS[state.scaling]}
          groups={[{ options: SCALINGS.map((s) => ({ value: s, label: SCALING_LABELS[s] })) }]}
          onChoose={(scaling) => controller.setScaling(scaling as Scaling)}
        />
        {windowed ? null : (
          <button
            type="button"
            className="proto-button"
            aria-label="Open in New Window"
            title="Open in New Window"
            onClick={() => openLink(session.host, presentAddress(session, current))}
          >
            <Glyph name="window" />
          </button>
        )}
        {onClose ? (
          <button
            type="button"
            className="proto-button"
            aria-label="Exit"
            title="Exit"
            onClick={onClose}
          >
            <Glyph name="close" />
          </button>
        ) : null}
      </div>
    </div>
  );
}

export type PlayerProps = {
  session: CanvasSession;
  start: string;
  /** Presenting over the editor: Escape with nothing else to close calls it. */
  onClose?: (() => void) | undefined;
  /** The present window: each screen is an entry of this history (CANVAS-PROTO-019). */
  history?: PlayerHistory | undefined;
};

export function Player({ session, start, onClose, history }: PlayerProps) {
  const [controller] = useState(() => new PlayerController(session, start, { history, onClose }));
  const state = useSyncExternalStore(controller.subscribe, controller.getState);
  const stageRef = useRef<HTMLDivElement>(null);
  const place = usePortalRoot();

  useEffect(() => controller.setOnClose(onClose), [controller, onClose]);
  useEffect(() => controller.attach(), [controller]);

  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const measure = () => controller.setViewport({ w: stage.clientWidth, h: stage.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [controller]);

  // Plays a ready navigation.
  const { move } = state;
  useLayoutEffect(() => {
    if (move?.ready) controller.play(move);
  }, [controller, move]);

  // The top screen takes the focus, in the same commit that shows it: a key pressed once a
  // closed overlay is gone reaches the screen under it.
  const topKey = controller.topScreen.key;
  useLayoutEffect(() => controller.focusScreen(topKey), [controller, topKey]);

  const viewport = state.viewport;
  const top = state.stack.at(-1) as Entry;
  const screens: { entry: Entry; z: number }[] = [];
  if (move) {
    const frames = transitionFrames(move.transition, move.back);
    screens.push(
      { entry: move.from, z: frames.outgoingOnTop ? 2 : 1 },
      { entry: move.to, z: frames.outgoingOnTop ? 1 : 2 },
    );
  } else screens.push({ entry: top, z: 1 });
  const base = controller.base(state);
  const scrolls = state.scaling === 'fit-width' || state.scaling === 'actual';
  // Where each shown screen's frame is, for the comment layer's pins (CANVAS-COMMENT-011).
  const shown: ShownScreen[] = viewport
    ? [
        ...screens.map(({ entry }) => {
          const layout = controller.layoutOf(entry.frame, state);
          const box = screenBox(layout, viewport, state.scaling);
          return {
            entry,
            left: box.left - state.scroll.x,
            top: box.top - state.scroll.y,
            scale: layout.scale,
          };
        }),
        ...state.overlays.map((entry) => {
          const placed = controller.overlayLayout(entry, state);
          return { entry, left: placed.at.left, top: placed.at.top, scale: placed.layout.scale };
        }),
      ]
    : [];

  const player = (
    <div
      className="proto-player"
      role="dialog"
      aria-modal="true"
      aria-label="Prototype"
      data-stack={state.stack.length}
      data-overlays={state.overlays.length}
    >
      <Toolbar controller={controller} />
      <div className="proto-stage" ref={stageRef}>
        <div
          className="proto-screens"
          data-scrolls={scrolls || undefined}
          onScroll={(event) =>
            controller.setScroll({
              x: event.currentTarget.scrollLeft,
              y: event.currentTarget.scrollTop,
            })
          }
        >
          {viewport ? (
            <div
              className="proto-scroll"
              style={{
                width: Math.max(viewport.w, base.box.left + base.box.width),
                height: Math.max(viewport.h, base.box.top + base.box.height),
              }}
            >
              {screens.map(({ entry, z }) => {
                const layout = controller.layoutOf(entry.frame, state);
                const box = screenBox(layout, viewport, state.scaling);
                return (
                  <Screen
                    key={entry.key}
                    controller={controller}
                    entry={entry}
                    layout={layout}
                    style={{ left: box.left, top: box.top, zIndex: z }}
                  />
                );
              })}
            </div>
          ) : null}
        </div>
        {viewport
          ? state.overlays.map((entry, i) => {
              const placed = controller.overlayLayout(entry, state);
              const isTop = i === state.overlays.length - 1;
              return (
                <div key={entry.key} className="proto-overlay" style={{ zIndex: 10 + i }}>
                  <div
                    className="proto-layer"
                    data-backdrop={entry.overlay?.backdrop || undefined}
                    aria-hidden="true"
                    onClick={(event) => {
                      event.stopPropagation();
                      if (isTop && entry.overlay?.closeOutside) controller.closeOverlay();
                    }}
                  />
                  <Screen
                    controller={controller}
                    entry={entry}
                    layout={placed.layout}
                    style={{ left: placed.at.left, top: placed.at.top }}
                  />
                </div>
              );
            })
          : null}
        <PlayerComments controller={controller} screens={shown} />
      </div>
    </div>
  );
  return history ? player : createPortal(player, place);
}
