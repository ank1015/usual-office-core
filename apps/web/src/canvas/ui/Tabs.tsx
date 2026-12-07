// A sidebar header's tabs: text, the chosen one in a light grey pill; ← and → move between them.
// spec: "The look" (a grey pill) is taken over the accent list's "chosen sidebar tab", as Figma.
import './ui.css';

export function Tabs<T extends string>({
  label,
  tabs,
  chosen,
  choose,
}: {
  label: string;
  /** `dot`: something waits there (CANVAS-COMP-034). */
  tabs: readonly { id: T; label: string; dot?: boolean | undefined }[];
  chosen: T;
  choose: (id: T) => void;
}) {
  return (
    <div className="cv-ui-tabs" role="tablist" aria-label={label}>
      {tabs.map((t, i) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          className="cv-ui-tab"
          aria-selected={t.id === chosen}
          tabIndex={t.id === chosen ? 0 : -1}
          onClick={() => choose(t.id)}
          onKeyDown={(e) => {
            const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
            if (!step) return;
            e.preventDefault();
            const next = tabs[(i + step + tabs.length) % tabs.length];
            if (!next) return;
            choose(next.id);
            const buttons = e.currentTarget.parentElement?.children;
            const button = buttons?.[tabs.indexOf(next)];
            if (button instanceof HTMLElement) button.focus();
          }}
        >
          {t.label}
          {t.dot ? <span className="cv-ui-tab-dot" aria-hidden="true" /> : null}
        </button>
      ))}
    </div>
  );
}
