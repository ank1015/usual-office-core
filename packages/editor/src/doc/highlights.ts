// The browser's custom highlights (`CSS.highlights`, drawn by `::highlight` in `doc.css`) are one
// registry for the page: a name set by one editor would take away another's ranges. So each name
// is drawn from every owner's ranges, and an owner sets or clears only its own.

// Per page by nature: the registry it fills is the page's. Kept by each owner (an editor's part).
const owned = new Map<string, Map<object, readonly AbstractRange[]>>();

/** Shows `ranges` as `owner`'s part of the highlight `name`; none takes its part away. */
export function showHighlight(
  name: string,
  owner: object,
  ranges: readonly AbstractRange[] | undefined,
): void {
  const registry = globalThis.CSS?.highlights;
  if (!registry) return;
  let owners = owned.get(name);
  if (!owners) {
    owners = new Map();
    owned.set(name, owners);
  }
  if (ranges) owners.set(owner, ranges);
  else owners.delete(owner);
  if (owners.size === 0) {
    owned.delete(name);
    registry.delete(name);
    return;
  }
  const highlight = new Highlight();
  for (const each of owners.values()) for (const range of each) highlight.add(range);
  registry.set(name, highlight);
}
