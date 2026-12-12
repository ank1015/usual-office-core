// One for the page, as the system's clipboard is: a sheet copied in one editor pastes in another.
let snapshot: string | undefined;

export function copySheet(snapshotToCopy: string) {
  snapshot = snapshotToCopy;
}

export function copiedSheet() {
  return snapshot;
}
