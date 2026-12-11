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

/**
 * Elements the editor's own gestures styled since they were last rendered. A committed preview
 * stays on the element until the render that stores it; where the stored edit went elsewhere
 * (an Option-drag moves the copy), that render must put the element back, so its attributes
 * follow the render as given rather than the three-way merge that keeps a script's changes.
 */
export const restyled = new WeakSet<Element>();
