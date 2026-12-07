// A Storybook build's story list (CANVAS-IO-018): `index.json` (v4, v5) or `stories.json` (v3,
// v6), stories only (not docs), grouped by title into components named by the title's last part
// (more of the path when two clash), each with its base story.

/** A story of the build. */
/** A story; `importPath` is its stories file, as the index names it. */
export type Story = { id: string; name: string; title: string; importPath?: string };

/** A component of the build: its stories and the one to capture. */
export type StoryComponent = { title: string; name: string; stories: Story[]; base: string };

export const NOT_STORYBOOK = "This folder isn't a Storybook build.";
/** The most components one import takes. */
export const MAX_COMPONENTS = 60;

const BASE_NAMES = ['Default', 'Primary', 'Basic', 'Playground'];

/** The stories an index lists, from `index.json` or `stories.json` text. */
export function parseIndex(text: string): Story[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(NOT_STORYBOOK);
  }
  const index = parsed as { entries?: unknown; stories?: unknown } | null;
  const table = (index?.entries ?? index?.stories) as Record<string, unknown> | undefined;
  if (!table || typeof table !== 'object') throw new Error(NOT_STORYBOOK);
  const stories: Story[] = [];
  for (const [key, raw] of Object.entries(table)) {
    const entry = raw as {
      id?: unknown;
      name?: unknown;
      title?: unknown;
      kind?: unknown;
      type?: unknown;
      importPath?: unknown;
      parameters?: { docsOnly?: unknown };
    };
    if (entry.type === 'docs' || entry.parameters?.docsOnly === true) continue;
    const title = typeof entry.title === 'string' ? entry.title : entry.kind;
    if (typeof title !== 'string') continue;
    stories.push({
      id: typeof entry.id === 'string' ? entry.id : key,
      name: typeof entry.name === 'string' ? entry.name : key,
      title,
      ...(typeof entry.importPath === 'string' && { importPath: entry.importPath }),
    });
  }
  return stories;
}

/** The base story: Default, Primary, Basic or Playground, else the first. */
export function baseStory(stories: readonly Story[]): string {
  for (const name of BASE_NAMES) {
    const found = stories.find((s) => s.name.toLowerCase() === name.toLowerCase());
    if (found) return found.id;
  }
  return stories[0]?.id ?? '';
}

const parts = (title: string) =>
  title
    .split('/')
    .map((p) => p.trim())
    .filter(Boolean);

/** Stories grouped by title into components, named by the title's last part. */
export function components(stories: readonly Story[]): StoryComponent[] {
  const byTitle = new Map<string, Story[]>();
  for (const s of stories) byTitle.set(s.title, [...(byTitle.get(s.title) ?? []), s]);
  const titles = [...byTitle.keys()];
  // The fewest last parts that tell the titles apart.
  const names = new Map<string, string>();
  for (const title of titles) {
    const own = parts(title);
    let n = 1;
    const clashes = (k: number) =>
      titles.some(
        (other) => other !== title && parts(other).slice(-k).join(' ') === own.slice(-k).join(' '),
      );
    while (n < own.length && clashes(n)) n++;
    names.set(title, own.slice(-n).join(' ') || title);
  }
  return titles.map((title) => {
    const list = byTitle.get(title) ?? [];
    return { title, name: names.get(title) ?? title, stories: list, base: baseStory(list) };
  });
}
