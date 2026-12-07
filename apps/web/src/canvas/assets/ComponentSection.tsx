// The design panel's component section (CANVAS-COMP-035), first in the panel when the picked
// element is a main or inside an instance (an instance wins over a main around it). The editing
// part's Design pane puts it at its top: `<ComponentSection session={session} />` renders nothing
// otherwise.

import type { CanvasSession } from '../session.ts';
import { useCanvasView } from '../session.ts';
import { Check, Field, FieldGrid, Section, Select } from '../ui/index.ts';
import { componentAt, detachInstance, goToMain, makeBinding, resetOverrides } from './commands.ts';
import { consumersOf, useLibraries } from './workbook.ts';
import './assets.css';

function InstanceSection({
  session,
  context,
}: {
  session: CanvasSession;
  context: Extract<ReturnType<typeof componentAt>, { kind: 'instance' }>;
}) {
  const { canvas } = session;
  const entry = canvas.components().find((c) => c.id === context.component);
  const off = session.viewing;
  if (!entry) {
    return (
      <Section title="Instance">
        <p className="as-note">Main component deleted</p>
        <div className="as-actions">
          <button
            type="button"
            className="as-button"
            disabled={off}
            onClick={() =>
              session.apply({ type: 'restoreComponent', component: context.component })
            }
          >
            Restore component
          </button>
          <button
            type="button"
            className="as-button"
            disabled={off}
            onClick={() => detachInstance(session, context)}
          >
            Detach
          </button>
        </div>
      </Section>
    );
  }
  const props = canvas.component(context.component).props;
  const set = (name: string, value: string) =>
    session.apply(
      {
        type: 'changeInstances',
        frame: context.frame,
        changes: [{ instance: context.root, props: { [name]: value } }],
      },
      { join: `instance-prop:${context.root}:${name}` },
    );
  const count = Object.keys(context.props).length + context.overridden.length;
  return (
    <Section title="Instance">
      <p className="as-name">{entry.name}</p>
      <button
        type="button"
        className="as-button"
        onClick={() => session.pick({ frame: context.frame, elements: [context.root] })}
      >
        Select the whole instance
      </button>
      {props.length ? (
        <div className="as-props">
          {props.map((p) => {
            const value = context.props[p.name] ?? p.default ?? '';
            if (p.kind === 'enum')
              return (
                <Select
                  key={p.name}
                  label={p.name}
                  value={value}
                  disabled={off}
                  options={(p.options ?? []).map((o) => ({ value: o, label: o }))}
                  onChoose={(v) => set(p.name, v)}
                />
              );
            if (p.kind === 'boolean')
              return (
                <Check
                  key={p.name}
                  label={p.name}
                  checked={value !== 'false'}
                  disabled={off}
                  onChange={(on) => set(p.name, on ? 'true' : 'false')}
                />
              );
            return (
              <Field
                key={p.name}
                label={p.name}
                value={value}
                disabled={off}
                {...(p.kind === 'link' && { placeholder: 'https://…' })}
                onCommit={(text) => set(p.name, text)}
              />
            );
          })}
        </div>
      ) : null}
      <FieldGrid columns={2}>
        <button
          type="button"
          className="as-button"
          disabled={off || context.part === undefined || !context.overridden.includes(context.part)}
          onClick={() =>
            context.part !== undefined && resetOverrides(session, context, [context.part])
          }
        >
          Reset this element
        </button>
        <button
          type="button"
          className="as-button"
          disabled={off || count === 0}
          onClick={() => resetOverrides(session, context, true)}
        >
          Reset all ({count})
        </button>
        <button
          type="button"
          className="as-button"
          disabled={off}
          onClick={() => detachInstance(session, context)}
        >
          Detach
        </button>
        <button
          type="button"
          className="as-button"
          onClick={() => goToMain(session, context.component)}
        >
          Go to main
        </button>
      </FieldGrid>
    </Section>
  );
}

function MainSection({
  session,
  context,
}: {
  session: CanvasSession;
  context: Extract<ReturnType<typeof componentAt>, { kind: 'main' }>;
}) {
  const { canvas } = session;
  useLibraries(session);
  const consumers = consumersOf(session);
  const entry = canvas.components().find((c) => c.id === context.component);
  if (!entry) return null;
  const view = canvas.component(context.component);
  const off = session.viewing;
  const n = entry.usage.instances;
  // Another tab that links it from this library has its own instances, which this count leaves
  // out: "yet" would be wrong there.
  const elsewhere = consumers.some((c) => c.links.some((l) => l.component === entry.id));
  const inside = context.element !== context.root;
  return (
    <Section title="Main">
      <p className="as-name">{entry.name}</p>
      <p className="as-note">
        {n > 0
          ? `Changes here reach ${n} instance${n === 1 ? '' : 's'}.`
          : elsewhere
            ? 'No instances on this canvas.'
            : 'No instances yet.'}
      </p>
      <span className="as-caption" aria-hidden="true">
        Description
      </span>
      <Field
        title="Description"
        className="as-description"
        placeholder="When should this be used?"
        value={entry.description}
        disabled={off}
        onCommit={(description) =>
          description !== entry.description &&
          session.apply({ type: 'updateComponent', component: entry.id, description })
        }
      />
      {view.props.length || view.slots.length ? (
        <ul className="as-prop-list" aria-label="Props">
          {view.props.map((p) => (
            <li key={p.name}>
              <span>{p.name}</span>
              <span className="as-kind">{p.kind}</span>
            </li>
          ))}
          {view.slots.map((s) => (
            <li key={`slot:${s.name}`}>
              <span>{s.name}</span>
              <span className="as-kind">slot</span>
            </li>
          ))}
        </ul>
      ) : null}
      <FieldGrid columns={2}>
        <button
          type="button"
          className="as-button"
          disabled={off}
          onClick={() => makeBinding(session, context, 'prop')}
        >
          Make a prop
        </button>
        <button
          type="button"
          className="as-button"
          disabled={off || !inside}
          onClick={() => makeBinding(session, context, 'slot')}
        >
          Make a slot
        </button>
      </FieldGrid>
    </Section>
  );
}

export function ComponentSection({ session }: { session: CanvasSession }) {
  const picked = useCanvasView(session, (v) => v.picked);
  useCanvasView(session, (v) => v.generation);
  const context = picked ? componentAt(session) : undefined;
  if (!context) return null;
  return context.kind === 'instance' ? (
    <InstanceSection session={session} context={context} />
  ) : (
    <MainSection session={session} context={context} />
  );
}
