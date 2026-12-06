// The toolbar (CANVAS-STAGE-001, -007): floating over the stage's foot, left to right Select
// (Hand in its ⌄ menu), Frame, Shapes (Rectangle and Ellipse in its ⌄ menu, showing the last
// chosen), Pen, Text and Comment. The chosen tool is filled with the accent. Comment carries the
// page's count of active threads.
import { useState } from 'react';

import { Icon } from '../../editor/ribbon/Icon.tsx';
import { Dropdown, MenuEntries, useDropdown } from '../../editor/ribbon/menu.tsx';
import { useCanvasSession, type CanvasSession, type ToolId } from '../session.ts';
import { IconButton } from '../ui/index.ts';

const NAMES: Record<ToolId, { label: string; key: string }> = {
  select: { label: 'Select', key: 'V' },
  hand: { label: 'Hand', key: 'H' },
  frame: { label: 'Frame', key: 'F' },
  rectangle: { label: 'Rectangle', key: 'R' },
  ellipse: { label: 'Ellipse', key: 'O' },
  pen: { label: 'Pen', key: 'P' },
  text: { label: 'Text', key: 'T' },
};

/** The page's active comment threads (CANVAS-COMMENT-010). */
function activeThreads(session: CanvasSession, page: string): number {
  try {
    return session.canvas.comments({ page, status: 'active' }).length;
  } catch {
    return 0;
  }
}

/** A group's ⌄: its tools, each with its letter. */
function GroupMenu({
  label,
  tools,
  chosen,
  disabled,
  choose,
}: {
  label: string;
  tools: readonly ToolId[];
  chosen: ToolId | undefined;
  disabled: (tool: ToolId) => boolean;
  choose: (tool: ToolId) => void;
}) {
  const menu = useDropdown();
  return (
    <>
      <button
        type="button"
        className="cv-toolbar-more"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={menu.open}
        data-tip={label}
        onPointerDown={(e) => e.preventDefault()}
        onClick={(e) => menu.toggle(e.currentTarget)}
      >
        <Icon icon="chevron-down" size={12} />
      </button>
      <Dropdown state={menu} label={label} className="cv-menu">
        {() => (
          <MenuEntries
            entries={tools.map((tool) => ({
              label: NAMES[tool].label,
              icon: `canvas:${tool}`,
              note: NAMES[tool].key,
              checked: tool === chosen,
              disabled: disabled(tool),
              run: () => choose(tool),
            }))}
          />
        )}
      </Dropdown>
    </>
  );
}

export function Toolbar({ session, focus }: { session: CanvasSession; focus: () => void }) {
  const view = useCanvasSession(session);
  const commenting = view.mode === 'comment';
  const count = activeThreads(session, view.page);
  const tool = commenting ? undefined : view.tool;
  // Each group's button shows the last of its tools chosen.
  const [mover, setMover] = useState<'select' | 'hand'>('select');
  const [shape, setShape] = useState<'rectangle' | 'ellipse'>('rectangle');
  if ((view.tool === 'select' || view.tool === 'hand') && view.tool !== mover) setMover(view.tool);
  if ((view.tool === 'rectangle' || view.tool === 'ellipse') && view.tool !== shape)
    setShape(view.tool);
  const off = (id: ToolId) => session.viewing && id !== 'select' && id !== 'hand';
  const choose = (id: ToolId) => {
    if (commenting) session.setMode('editing');
    session.setTool(id);
    focus();
  };
  const button = (id: ToolId, chosen = tool === id) => (
    <IconButton
      key={id}
      icon={`canvas:${id}`}
      label={NAMES[id].label}
      shortcut={NAMES[id].key}
      size={32}
      tone="accent"
      pressed={chosen}
      disabled={off(id)}
      onPointerDown={(e) => e.preventDefault()}
      onClick={() => choose(id)}
    />
  );
  return (
    <div className="cv-toolbar" role="toolbar" aria-label="Tools">
      <span className="cv-toolbar-group">
        {button(mover, tool === 'select' || tool === 'hand')}
        <GroupMenu
          label="Select Tools"
          tools={['select', 'hand']}
          chosen={tool}
          disabled={off}
          choose={choose}
        />
      </span>
      {button('frame')}
      <span className="cv-toolbar-group">
        {button(shape, tool === 'rectangle' || tool === 'ellipse')}
        <GroupMenu
          label="Shape Tools"
          tools={['rectangle', 'ellipse']}
          chosen={tool}
          disabled={off}
          choose={choose}
        />
      </span>
      {button('pen')}
      {button('text')}
      <span className="cv-toolbar-divider" />
      <span className="cv-toolbar-group">
        <IconButton
          icon="canvas:comment"
          label="Comment"
          shortcut="C"
          size={32}
          tone="accent"
          pressed={commenting}
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => {
            session.setMode(commenting ? 'editing' : 'comment');
            focus();
          }}
        />
        {count > 0 ? (
          <span className="cv-badge" aria-label={`${count} active threads`}>
            {count}
          </span>
        ) : null}
      </span>
    </div>
  );
}
