import { currentEditor, type EditorInstance, hostOf, print } from '../host.tsx';

// Per page by nature: the page's title, and which editor's pages the browser prints. The
// browser prints one page at a time; while it does, the editor that asked draws its pages.
let restoreTitle: (() => void) | undefined;
let printing: EditorInstance | undefined;

/** The editor being printed: the one that asked, or for the browser's own Print the one the
 * person works in. */
export function printingEditor(): EditorInstance {
  return printing ?? currentEditor();
}

/** Prints `editor`'s pages (by default the one the person works in) as its host says, as `name`. */
export function printDocument(name?: string, editor: EditorInstance = currentEditor()) {
  restoreTitle?.();
  printing = editor;
  const done = () => {
    if (printing === editor) printing = undefined;
    window.removeEventListener('afterprint', done);
  };
  window.addEventListener('afterprint', done);
  if (name !== undefined) {
    // Browsers use the document title as the suggested name when saving a print as PDF.
    const original = document.title;
    document.title = name;
    const restore = () => {
      if (document.title === name) document.title = original;
      restoreTitle = undefined;
      window.removeEventListener('afterprint', restore);
    };
    restoreTitle = restore;
    window.addEventListener('afterprint', restore);
  }
  try {
    print(hostOf(editor.root.current));
  } catch (error) {
    restoreTitle?.();
    done();
    throw error;
  }
}
