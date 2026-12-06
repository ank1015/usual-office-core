// The tool rail (CANVAS-STAGE-001, -007): Select, Hand, Frame, Rectangle, Ellipse, Pen, Text and
// Comment, the chosen one tinted with the accent. Comment carries the page's active threads.
import { Icon } from '../../editor/ribbon/Icon.tsx';
import { useCanvasSession, type CanvasSession, type ToolId } from '../session.ts';

export const TOOLS: readonly { id: ToolId; label: string; key: string }[] = [
  { id: 'select', label: 'Select', key: 'V' },
  { id: 'hand', label: 'Hand', key: 'H' },
  { id: 'frame', label: 'Frame', key: 'F' },
  { id: 'rectangle', label: 'Rectangle', key: 'R' },
  { id: 'ellipse', label: 'Ellipse', key: 'O' },
  { id: 'pen', label: 'Pen', key: 'P' },
  { id: 'text', label: 'Text', key: 'T' },
];

/** The page's active comment threads (CANVAS-COMMENT-010). */
function activeThreads(session: CanvasSession, page: string): number {
  try {
    return session.canvas.comments({ page, status: 'active' }).length;
  } catch {
    return 0;
  }
}

export function ToolRail({ session, focus }: { session: CanvasSession; focus: () => void }) {
  const view = useCanvasSession(session);
  const commenting = view.mode === 'comment';
  const count = activeThreads(session, view.page);
  const button = (id: ToolId, label: string, key: string) => {
    const off = session.viewing && id !== 'select' && id !== 'hand';
    const chosen = !commenting && view.tool === id;
    return (
      <button
        key={id}
        type="button"
        className="cv-tool"
        aria-label={label}
        aria-pressed={chosen}
        data-tip={`${label} (${key})`}
        disabled={off}
        onPointerDown={(e) => e.preventDefault()}
        onClick={() => {
          if (commenting) session.setMode('editing');
          session.setTool(id);
          focus();
        }}
      >
        <Icon icon={`canvas:${id}`} size={20} />
      </button>
    );
  };
  return (
    <div className="cv-rail" role="toolbar" aria-label="Tools" aria-orientation="vertical">
      {TOOLS.slice(0, 2).map((t) => button(t.id, t.label, t.key))}
      <hr className="cv-rail-divider" />
      {TOOLS.slice(2).map((t) => button(t.id, t.label, t.key))}
      <hr className="cv-rail-divider" />
      <button
        type="button"
        className="cv-tool"
        aria-label="Comment"
        aria-pressed={commenting}
        data-tip="Comment (C)"
        onPointerDown={(e) => e.preventDefault()}
        onClick={() => {
          session.setMode(commenting ? 'editing' : 'comment');
          focus();
        }}
      >
        <Icon icon="canvas:comment" size={20} />
        {count > 0 ? (
          <span className="cv-badge" aria-label={`${count} active threads`}>
            {count}
          </span>
        ) : null}
      </button>
    </div>
  );
}
