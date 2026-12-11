// The Prototype pane (CANVAS-PROTO-020): the picked element's interactions, each change one
// operation and one undo step, and the selected frame's flow start.

import type { Op } from '@usual-office/core/canvas';
import { useCanvasFrame, useCanvasProtoVersion } from '../mirror.ts';
import { type CanvasSession, useCanvasView } from '../session.ts';
import type { SlotProps } from '../slots.tsx';
import {
  Check,
  Field,
  FieldGrid,
  IconButton,
  NumberField,
  Section,
  Select,
  type SelectGroup,
  type SelectOption,
} from '../ui/index.ts';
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

const defaultBackdrop = (position: Position) => position === 'center';

/** What the engine takes for an interaction's fields. */
type Fields = Partial<Omit<Interaction, 'id' | 'overlay'>> & { overlay?: Overlay };

type Target = { frame: string; element: string };

/** The element's interactions, or why there are none to show. */
function read(session: CanvasSession, target: Target) {
  try {
    const frame = session.mirror.frame(target.frame);
    if (!frame) return undefined;
    const node = session.mirror.frameTreeMap(target.frame).get(target.element);
    if (!node) return undefined;
    return {
      interactions: session.canvas.interactions(target.frame, target.element) as Interaction[],
      locked: node.locked || frame.locked,
    };
  } catch {
    return undefined;
  }
}

/** The trigger's height in design px. */
const triggerHeight = async (session: CanvasSession, target: Target) =>
  Math.round((await locateElement(session, target.frame, target.element))?.height ?? 0);

const optionsOf = <T extends string>(labels: Record<T, string>, order?: readonly T[]) =>
  (order ?? (Object.keys(labels) as T[])).map((value) => ({ value, label: labels[value] }));

/** Every frame of the tab by page, and the value when it names none. */
function frameOptions(
  session: CanvasSession,
  value: string,
): (SelectOption<string> | SelectGroup<string>)[] {
  const { mirror } = session;
  const missing = mirror.frameById.has(value) ? [] : [{ value, label: `Missing frame ${value}` }];
  return [
    ...missing,
    ...mirror.pages.map((page) => ({
      label: page.name,
      options: mirror
        .framesOnPage(page.id)
        .map((frame) => ({ value: frame.id, label: frame.name })),
    })),
  ];
}

/** What an interaction does, in a few words, for its header. */
function summary(session: CanvasSession, interaction: Interaction): string {
  const on = TRIGGERS[interaction.trigger];
  const action = ACTIONS[interaction.action];
  const to =
    interaction.action === 'navigate' || opensOverlay(interaction.action)
      ? ((interaction.target ? session.mirror.frame(interaction.target)?.name : undefined) ??
        'Missing frame')
      : undefined;
  return to ? `${on} · ${action} ${to}` : `${on} · ${action}`;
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
  const framed = interaction.action === 'navigate' || opensOverlay(interaction.action);
  return (
    <fieldset className="proto-interaction" aria-label={`Interaction ${index + 1}`}>
      <div className="proto-interaction-head">
        <span className="proto-summary">{summary(session, interaction)}</span>
        <IconButton
          icon={<Glyph name="minus" />}
          label="Remove Interaction"
          disabled={locked}
          onClick={() => session.apply([{ type: 'removeInteraction', ...target, at }])}
        />
      </div>
      <FieldGrid>
        <Select
          title="Trigger"
          value={interaction.trigger}
          options={optionsOf(TRIGGERS)}
          disabled={locked}
          onChoose={setTrigger}
        />
        <Select
          title="Action"
          value={interaction.action}
          options={optionsOf(ACTIONS)}
          disabled={locked}
          onChoose={setAction}
        />
      </FieldGrid>
      {interaction.trigger === 'delay' ? (
        <NumberField
          label="After"
          title="After (ms)"
          unit="ms"
          value={interaction.delay ?? 0}
          min={0}
          precision={0}
          step={100}
          disabled={locked}
          onCommit={(delay) => change({ delay: Math.max(0, Math.round(delay)) })}
        />
      ) : null}
      {interaction.trigger === 'key' ? (
        <Field
          label="Key"
          value={interaction.key === ' ' ? 'Space' : (interaction.key ?? '')}
          disabled={locked}
          onCommit={(key) =>
            key.trim() && change({ key: key.trim() === 'Space' ? ' ' : key.trim() })
          }
        />
      ) : null}
      {framed ? (
        <Select
          label="To"
          title="Frame"
          value={interaction.target ?? ''}
          options={frameOptions(session, interaction.target ?? '')}
          disabled={locked}
          onChoose={(frame) => change({ target: frame })}
        />
      ) : null}
      {interaction.action === 'scroll-to' ? (
        <Field
          label="To"
          title="Element"
          value={interaction.target ?? ''}
          disabled={locked}
          onCommit={(selector) => selector.trim() && change({ target: selector.trim() })}
        />
      ) : null}
      {interaction.action === 'url' ? (
        <Field
          label="URL"
          value={interaction.target ?? ''}
          placeholder="https://…"
          disabled={locked}
          onCommit={(url) => url.trim() && change({ target: url.trim() })}
        />
      ) : null}
      {overlay ? (
        <>
          <Select
            title="Position"
            value={overlay.position}
            options={optionsOf(POSITION_LABELS, POSITIONS)}
            disabled={locked}
            onChoose={(position) => void setPosition(position)}
          />
          {overlay.position === 'anchor' ? (
            <FieldGrid>
              <NumberField
                label="X"
                title="Offset X"
                value={overlay.offset.x}
                precision={0}
                disabled={locked}
                onCommit={(x) => setOverlay({ offset: { ...overlay.offset, x: Math.round(x) } })}
              />
              <NumberField
                label="Y"
                title="Offset Y"
                value={overlay.offset.y}
                precision={0}
                disabled={locked}
                onCommit={(y) => setOverlay({ offset: { ...overlay.offset, y: Math.round(y) } })}
              />
            </FieldGrid>
          ) : null}
          <Check
            label="Close when clicking outside"
            checked={overlay.closeOutside}
            disabled={locked}
            onChange={(closeOutside) => setOverlay({ closeOutside })}
          />
          <Check
            label="Darken background"
            checked={overlay.backdrop}
            disabled={locked}
            onChange={(backdrop) => setOverlay({ backdrop })}
          />
        </>
      ) : null}
      {interaction.action !== 'scroll-to' && interaction.action !== 'url' ? (
        <FieldGrid>
          <Select
            title="Motion"
            value={interaction.transition}
            options={optionsOf(TRANSITION_LABELS, TRANSITIONS)}
            disabled={locked}
            onChoose={(transition) => change({ transition })}
          />
          {interaction.transition === 'instant' ? null : (
            <NumberField
              title="Duration (ms)"
              unit="ms"
              value={interaction.duration}
              min={1}
              precision={0}
              step={50}
              disabled={locked}
              onCommit={(duration) => change({ duration: Math.max(1, Math.round(duration)) })}
            />
          )}
        </FieldGrid>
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
  const page = entry.page;
  const starts = canvas.pages().find((p) => p.id === page)?.flowStart === frame;
  return (
    <Section
      title="Flow"
      actions={
        starts ? null : (
          <IconButton
            icon="canvas:add"
            label="Start flow here"
            disabled={session.viewing}
            onClick={() => session.apply([{ type: 'setFlowStart', page, frame }])}
          />
        )
      }
    >
      {starts ? (
        <div className="proto-flow">
          <Glyph name="play" />
          <span className="proto-flow-name">{entry.name}</span>
          <span className="proto-flow-note">Starts here</span>
        </div>
      ) : undefined}
    </Section>
  );
}

export function PrototypePane({ session }: SlotProps) {
  const picked = useCanvasView(session, (v) => v.picked);
  const selection = useCanvasView(session, (v) => v.selection);
  const viewing = useCanvasView(session, (v) => v.mode === 'viewing');
  useCanvasProtoVersion(session);
  const element = picked?.elements.length === 1 ? picked.elements[0] : undefined;
  const frame = picked?.frame ?? (selection.length === 1 ? selection[0] : undefined);
  useCanvasFrame(session, frame);
  const target = element !== undefined && frame !== undefined ? { frame, element } : undefined;
  const found = target ? read(session, target) : undefined;
  const locked = (found?.locked ?? false) || viewing;

  return (
    <div className="proto-pane">
      {frame !== undefined ? <FlowSection session={session} frame={frame} /> : null}
      {target ? (
        <Section
          title="Interactions"
          actions={
            <IconButton
              icon="canvas:add"
              label="Add Interaction"
              disabled={!found || locked}
              onClick={() => {
                const to = session.mirror.frames.find((f) => f.id !== target.frame)?.id;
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
            />
          }
        >
          {found ? (
            found.interactions.length ? (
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
            ) : undefined
          ) : (
            <p className="proto-note">
              This element was made by a script and has no markup to hold interactions.
            </p>
          )}
        </Section>
      ) : null}
    </div>
  );
}
