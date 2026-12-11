// Excel's message box: a title, a line or two, and OK. Remove Duplicates' result, Flash Fill and
// Auto Outline's "cannot" use it.

import { useEditor } from '../../editor.tsx';
import { openDialog } from '../hosts.tsx';
import { RibbonDialog } from '../RibbonDialog.tsx';
import type { InScope } from '../../scope.ts';

function Message({ title, text, close }: { title: string; text: string; close: () => void }) {
  const { focusGrid } = useEditor();
  return (
    <RibbonDialog
      title={title}
      close={close}
      className="x-message"
      action="OK"
      submit={() => {
        close();
        queueMicrotask(focusGrid);
      }}
    >
      <p className="x-message-text" role="status">
        {text}
      </p>
    </RibbonDialog>
  );
}

export function openMessage(scope: InScope, title: string, text: string) {
  openDialog(scope, (close) => <Message title={title} text={text} close={close} />);
}
