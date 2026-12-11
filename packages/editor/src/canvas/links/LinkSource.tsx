// The design panel's link section (CANVAS-LINK-010): for a picked element that a data link
// uses, the source's text form (LINK-REF-002), opening the source, and its error in words.
// B's Design pane mounts it as `<LinkSource session={session} />`; it draws nothing otherwise.

import { useCanvasView } from '../session.ts';
import type { SlotProps } from '../slots.tsx';
import { Section } from '../ui/index.ts';
import { linkOfPicked, openSource, sourceHref } from './commands.ts';
import { errorText, referenceOf } from './logic.ts';

export function LinkSource({ session }: SlotProps) {
  useCanvasView(session, (v) => v.picked);
  useCanvasView(session, (v) => v.generation);
  const view = linkOfPicked(session);
  if (!view) return null;
  const ref = referenceOf(view);
  const error = errorText(view.error, view.shown, view.cached);
  return (
    <Section title="Link" className="ln-source">
      {ref ? (
        <a
          className="ln-source-text"
          href={sourceHref(ref)}
          onClick={(e) => {
            e.preventDefault();
            openSource(view, session.navigate);
          }}
        >
          {view.shown}
        </a>
      ) : (
        <span className="ln-source-text">{view.shown}</span>
      )}
      {error ? (
        <p className="ln-source-error" role="status">
          {error}
        </p>
      ) : null}
    </Section>
  );
}
