let snapshot: string | undefined;

export function copySheet(snapshotToCopy: string) {
  snapshot = snapshotToCopy;
}

export function copiedSheet() {
  return snapshot;
}
