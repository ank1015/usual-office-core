// The Prototype pane (CANVAS-PROTO-020): the picked element's interactions, each change one
// operation and one undo step, and the selected frame's flow start.

import type { Op } from '@usual-office/core/canvas';
import { type ReactNode, useState } from 'react';

import { type CanvasSession, useCanvasView } from '../session.ts';
import type { SlotProps } from '../slots.tsx';
import { Glyph } from './glyphs.tsx';
import { locateElement } from './scan.ts';
import {
  type ActionKind,
  type Interaction,
  type Overlay,
  POSITIONS,
  type Position,
  TRANSITIONS,
  type Transition,
  type Trigger,
  opensOverlay,
} from './interactions.ts';
import './prototype.css';

const TRIGGERS: Record<Trigger, string> = {
  click: 'Click',
  hover: 'Hover',
  press: 'Press',
  delay: 'After Delay',
  key: 'Key',
};

const ACTIONS: Record<ActionKind, string> = {
  navigate: 'Navigate To',
  back: 'Back',
  overlay: 'Open Overlay',
  'swap-overlay': 'Swap Overlay',
  'close-overlay': 'Close Overlay',
  'scroll-to': 'Scroll To',
  url: 'Open Link',
};

const POSITION_LABELS: Record<Position, string> = {
  center: 'Center',
  'top-left': 'Top Left',
  'top-center': 'Top Center',
  'top-right': 'Top Right',
  'bottom-left': 'Bottom Left',
  'bottom-center': 'Bottom Center',
  'bottom-right': 'Bottom Right',
  anchor: 'Anchored to Trigger',
};

const TRANSITION_LABELS: Record<Transition, string> = {
  instant: 'Instant',
  dissolve: 'Dissolve',
  'slide-left': 'Slide Left',
  'slide-right': 'Slide Right',
  'slide-up': 'Slide Up',
  'slide-down': 'Slide Down',
  'push-left': 'Push Left',
  'push-right': 'Push Right',
};

/** A whole number typed in a field, or nothing. */
function number(text: string) {
  const n = Number(text.trim());
  return text.trim() !== '' && Number.isFinite(n) ? Math.round(n) : undefined;
}

const defaultBackdrop = (position: Position) => position === 'center';

/** What the engine takes for an interaction's fields. */
type Fields = Partial<Omit<Interaction, 'id' | 'overlay'>> & { overlay?: Overlay };

type Target = { frame: string; element: string };

/** The element's interactions, or why there are none to show. */
function read(session: CanvasSession, target: Target) {
  try {
    const element = session.canvas.element(target.frame, target.element);
    const frame = session.canvas.frame(target.frame);
    return {
      interactions: session.canvas.interactions(target.frame, target.element) as Interaction[],
      locked: element.locked || frame.locked,
    };
  } catch {
    return undefined;
  }
}

/** The trigger's height in design px. */
const triggerHeight = async (session: CanvasSession, target: Target) =>
  Math.round((await locateElement(session, target.frame, target.element))?.height ?? 0);

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="proto-row">
      <span>{label}</span>
      {children}
    </label>
  );
}

/** A text or number field that applies on Enter or when it loses the focus. */
function Field({
  label,
  value,
  numeric,
  disabled,
  commit,
}: {
  label: string;
  value: string;
  numeric?: boolean;
  disabled: boolean;
  commit: (value: string) => void;
}) {
  const [draft, setDraft] = useState<string>();
  const done = () => {
    if (draft !== undefined && draft !== value) commit(draft);
    setDraft(undefined);
  };
  return (
    <Row label={label}>
      <input
        type="text"
        inputMode={numeric ? 'numeric' : undefined}
        className="proto-input"
        value={draft ?? value}
        disabled={disabled}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={done}
        onKeyDown={(event) => {
          if (event.key === 'Enter') done();
          if (event.key === 'Escape') setDraft(undefined);
        }}
      />
    </Row>
  );
}

function Choice<T extends string>({
  label,
  value,
  options,
  disabled,
  pick,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  disabled: boolean;
  pick: (value: T) => void;
}) {
  return (
    <Row label={label}>
      <select
        className="proto-input"
        value={value}
        disabled={disabled}
        onChange={(event) => pick(event.target.value as T)}
      >
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </Row>
  );
}

function FramePicker({
  session,
  value,
  disabled,
  pick,
}: {
  session: CanvasSession;
  value: string;
  disabled: boolean;
  pick: (frame: string) => void;
}) {
  const { canvas } = session;
  const pages = canvas.pages();
  const exists = canvas.frames().some((f) => f.id === value);
  return (
    <Row label="Frame">
      <select
        className="proto-input"
        value={value}
        disabled={disabled}
        onChange={(event) => pick(event.target.value)}
      >
        {exists ? null : <option value={value}>{`Missing frame ${value}`}</option>}
        {pages.map((page) => (
          <optgroup key={page.id} label={page.name}>
            {canvas.frames({ page: page.id }).map((frame) => (
              <option key={frame.id} value={frame.id}>
                {frame.name}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </Row>
  );
}

function InteractionEditor({
  session,
  target,
  interaction,
  index,
  locked,
}: {
  session: CanvasSession;
  target: Target;
  interaction: Interaction;
  index: number;
  locked: boolean;
}) {
  const at =
    interaction.id === undefined || interaction.id === null ? { index } : { id: interaction.id };
  const change = (fields: Fields) =>
    session.apply([{ type: 'changeInteraction', ...target, at, ...fields } as Op]);
  const otherFrame = () =>
    session.canvas.frames().find((f) => f.id !== target.frame)?.id ?? target.frame;

  const setAction = (action: ActionKind) => {
    const fields: Fields = { action };
    if (action === 'navigate' || opensOverlay(action)) {
      fields.target =
        interaction.target &&
        (interaction.action === 'navigate' || opensOverlay(interaction.action))
          ? interaction.target
          : otherFrame();
    } else if (action === 'url')
      fields.target = (interaction.action === 'url' && interaction.target) || 'https://example.com';
    else if (action === 'scroll-to')
      fields.target = (interaction.action === 'scroll-to' && interaction.target) || 'body';
    // Switching between overlay and swap-overlay keeps the settings.
    if (opensOverlay(action) && interaction.overlay) fields.overlay = interaction.overlay;
    change(fields);
  };

  const setTrigger = (trigger: Trigger) => {
    const fields: Fields = { trigger };
    if (trigger === 'delay') fields.delay = interaction.delay ?? 1000;
    if (trigger === 'key') fields.key = interaction.key ?? 'Enter';
    change(fields);
  };

  const setPosition = async (position: Position) => {
    const old = interaction.overlay;
    if (!old) return;
    const overlay: Overlay = { ...old, position };
    // A backdrop still at its position's default follows the new position's.
    if (old.backdrop === defaultBackdrop(old.position))
      overlay.backdrop = defaultBackdrop(position);
    // Anchored, it opens just below its trigger.
    if (position === 'anchor') overlay.offset = { x: 0, y: await triggerHeight(session, target) };
    change({ overlay });
  };

  const setOverlay = (fields: Partial<Overlay>) => {
    if (interaction.overlay) change({ overlay: { ...interaction.overlay, ...fields } });
  };

  const overlay = interaction.overlay;
  return (
    <fieldset className="proto-interaction" aria-label={`Interaction ${index + 1}`}>
      <div className="proto-interaction-head">
        <span>{`${TRIGGERS[interaction.trigger]} · ${ACTIONS[interaction.action]}`}</span>
        <button
          type="button"
          className="cv-icon-button"
          aria-label="Remove Interaction"
          title="Remove Interaction"
          disabled={locked}
          onClick={() => session.apply([{ type: 'removeInteraction', ...target, at }])}
        >
          <Glyph name="minus" />
        </button>
      </div>
      <Choice
        label="Trigger"
        value={interaction.trigger}
        options={Object.entries(TRIGGERS) as [Trigger, string][]}
        disabled={locked}
        pick={setTrigger}
      />
      {interaction.trigger === 'delay' ? (
        <Field
          label="After (ms)"
          numeric
          value={String(interaction.delay ?? 0)}
          disabled={locked}
          commit={(text) => {
            const delay = number(text);
            if (delay !== undefined && delay >= 0) change({ delay });
          }}
        />
      ) : null}
      {interaction.trigger === 'key' ? (
        <Field
          label="Key"
          value={interaction.key === ' ' ? 'Space' : (interaction.key ?? '')}
          disabled={locked}
          commit={(key) => key.trim() && change({ key: key.trim() === 'Space' ? ' ' : key.trim() })}
        />
      ) : null}
      <Choice
        label="Action"
        value={interaction.action}
        options={Object.entries(ACTIONS) as [ActionKind, string][]}
        disabled={locked}
        pick={setAction}
      />
      {interaction.action === 'navigate' || opensOverlay(interaction.action) ? (
        <FramePicker
          session={session}
          value={interaction.target ?? ''}
          disabled={locked}
          pick={(frame) => change({ target: frame })}
        />
      ) : null}
      {interaction.action === 'scroll-to' ? (
        <Field
          label="Element"
          value={interaction.target ?? ''}
          disabled={locked}
          commit={(selector) => selector.trim() && change({ target: selector.trim() })}
        />
      ) : null}
      {interaction.action === 'url' ? (
        <Field
          label="URL"
          value={interaction.target ?? ''}
          disabled={locked}
          commit={(url) => url.trim() && change({ target: url.trim() })}
        />
      ) : null}
      {overlay ? (
        <>
          <Choice
            label="Position"
            value={overlay.position}
            options={POSITIONS.map((p) => [p, POSITION_LABELS[p]] as const)}
            disabled={locked}
            pick={(position) => void setPosition(position)}
          />
          {overlay.position === 'anchor' ? (
            <>
              <Field
                label="Offset X"
                numeric
                value={String(overlay.offset.x)}
                disabled={locked}
                commit={(text) => {
                  const x = number(text);
                  if (x !== undefined) setOverlay({ offset: { ...overlay.offset, x } });
                }}
              />
              <Field
                label="Offset Y"
                numeric
                value={String(overlay.offset.y)}
                disabled={locked}
                commit={(text) => {
                  const y = number(text);
                  if (y !== undefined) setOverlay({ offset: { ...overlay.offset, y } });
                }}
              />
            </>
          ) : null}
          <label className="proto-check">
            <input
              type="checkbox"
              checked={overlay.closeOutside}
              disabled={locked}
              onChange={(event) => setOverlay({ closeOutside: event.target.checked })}
            />
            <span>Close when clicking outside</span>
          </label>
          <label className="proto-check">
            <input
              type="checkbox"
              checked={overlay.backdrop}
              disabled={locked}
              onChange={(event) => setOverlay({ backdrop: event.target.checked })}
            />
            <span>Darken background</span>
          </label>
        </>
      ) : null}
      {interaction.action !== 'scroll-to' && interaction.action !== 'url' ? (
        <div className="proto-motion">
          <Choice
            label="Motion"
            value={interaction.transition}
            options={TRANSITIONS.map((t) => [t, TRANSITION_LABELS[t]] as const)}
            disabled={locked}
            pick={(transition) => change({ transition })}
          />
          {interaction.transition === 'instant' ? null : (
            <Field
              label="Duration (ms)"
              numeric
              value={String(interaction.duration)}
              disabled={locked}
              commit={(text) => {
                const duration = number(text);
                if (duration !== undefined && duration >= 1) change({ duration });
              }}
            />
          )}
        </div>
      ) : null}
    </fieldset>
  );
}

function FlowSection({ session, frame }: { session: CanvasSession; frame: string }) {
  const { canvas } = session;
  let entry;
  try {
    entry = canvas.frame(frame);
  } catch {
    return null;
  }
  const starts = canvas.pages().find((p) => p.id === entry.page)?.flowStart === frame;
  return (
    <section className="proto-section" aria-label="Flow">
      <div className="cv-pane-heading">
        <span>Flow</span>
      </div>
      <div className="cv-field-row">
        {starts ? (
          <span className="proto-starts">Starts here</span>
        ) : (
          <button
            type="button"
            className="x-btn proto-start"
            disabled={session.viewing}
            onClick={() => session.apply([{ type: 'setFlowStart', page: entry.page, frame }])}
          >
            Start flow here
          </button>
        )}
      </div>
    </section>
  );
}

export function PrototypePane({ session }: SlotProps) {
  const picked = useCanvasView(session, (v) => v.picked);
  const selection = useCanvasView(session, (v) => v.selection);
  useCanvasView(session, (v) => v.revision);
  const element = picked?.elements.length === 1 ? picked.elements[0] : undefined;
  const frame = picked?.frame ?? (selection.length === 1 ? selection[0] : undefined);
  const target = element !== undefined && frame !== undefined ? { frame, element } : undefined;
  const found = target ? read(session, target) : undefined;
  const locked = (found?.locked ?? false) || session.viewing;

  return (
    <div className="proto-pane">
      {target ? (
        <section className="proto-section" aria-label="Interactions">
          <div className="cv-pane-heading">
            <span>Interactions</span>
            <button
              type="button"
              className="cv-icon-button"
              aria-label="Add Interaction"
              title="Add Interaction"
              disabled={!found || locked}
              onClick={() => {
                const to = session.canvas.frames().find((f) => f.id !== target.frame)?.id;
                session.apply([
                  {
                    type: 'addInteraction',
                    ...target,
                    interaction: to
                      ? { trigger: 'click', action: 'navigate', target: to }
                      : { trigger: 'click', action: 'back' },
                  },
                ]);
              }}
            >
              <Glyph name="plus" />
            </button>
          </div>
          {found ? (
            found.interactions.map((interaction, index) => (
              <InteractionEditor
                // oxlint-disable-next-line react/no-array-index-key -- id-less interactions are addressed by place
                key={`${interaction.id ?? ''}#${index}`}
                session={session}
                target={target}
                interaction={interaction}
                index={index}
                locked={locked}
              />
            ))
          ) : (
            <p className="proto-note">
              This element was made by a script and has no markup to hold interactions.
            </p>
          )}
        </section>
      ) : null}
      {frame !== undefined ? <FlowSection session={session} frame={frame} /> : null}
    </div>
  );
}
