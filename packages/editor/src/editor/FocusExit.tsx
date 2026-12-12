// The ✕ at the top right while a document is in Focus or a sheet in Full Screen (doc/focusView.ts):
// it brings the header, ribbon and status bar back and puts the keyboard back in the content.

import { setFocusView } from '../doc/focusView.ts';
import { Icon } from './ribbon/Icon.tsx';

export function FocusExit({ label, focus }: { label: string; focus: () => void }) {
  return (
    <button
      type="button"
      className="focus-exit"
      aria-label={label}
      data-tip={label}
      onPointerDown={(e) => e.preventDefault()}
      onClick={() => {
        setFocusView(false);
        focus();
      }}
    >
      <Icon icon="dismiss" size={16} />
    </button>
  );
}
