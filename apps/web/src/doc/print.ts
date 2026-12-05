let restoreTitle: (() => void) | undefined;

export function printDocument(name?: string) {
  restoreTitle?.();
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
    window.print();
  } catch (error) {
    restoreTitle?.();
    throw error;
  }
}
