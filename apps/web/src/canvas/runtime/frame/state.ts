// Runtime state other modules read.

/** The element whose text is being edited (CANVAS-EDIT-026), or null. */
export let editing: HTMLElement | null = null;

export function setEditing(element: HTMLElement | null): void {
  editing = element;
}

/** A standalone shape frame (CANVAS-MODEL-007): one target until it is entered. */
export let standalone = false;

export function setStandalone(value: boolean): void {
  standalone = value;
}
