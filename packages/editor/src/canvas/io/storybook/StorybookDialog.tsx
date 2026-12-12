// Insert › Storybook… (CANVAS-IO-018): pick a `storybook-static` folder, choose its components
// (each with its base story; at most 60), and import them as one undo step. A canvas that
// imported a folder before offers "Sync from <folder>", which asks for the folder again and
// imports again what was picked then.

import { useRef, useState } from 'react';

import { RibbonDialog } from '../../../editor/ribbon/controls.tsx';
import { showToast } from '../../../editor/toast.tsx';
import { openDialog } from '../../../editor/ribbon/hosts.tsx';
import type { CanvasSession } from '../../session.ts';
import { newId } from '../../stage/frames.ts';
import { Check, DIALOG, Select } from '../../ui/index.ts';
import { StoryFrame, isTextArg, variantValues } from './capture.ts';
import type { Folder } from './frame.ts';
import {
  MAX_COMPONENTS,
  NOT_STORYBOOK,
  type StoryComponent,
  components,
  parseIndex,
} from './stories.ts';
import {
  type Captured,
  MAX_TOKENS,
  type SourceRecord,
  importBatch,
  propName,
  storybookSources,
} from './write.ts';

/** The most renders one component takes: its base story and each variant value once. */
const MAX_RENDERS = 24;

export function openStorybook(session: CanvasSession) {
  openDialog((close) => <StorybookDialog session={session} close={close} />, session.editor);
}

/** A picked folder: its name and files by path from its root. */
type Picked = { name: string; files: Folder; components: StoryComponent[] };

async function readFolder(list: FileList): Promise<Picked> {
  const files = new Map<string, Blob>();
  let name = '';
  for (const file of list) {
    const path = file.webkitRelativePath || file.name;
    const [top, ...rest] = path.split('/');
    if (!rest.length) {
      files.set(path, file);
      continue;
    }
    name ||= top ?? '';
    files.set(rest.join('/'), file);
  }
  const index = files.get('index.json') ?? files.get('stories.json');
  if (!index) throw new Error(NOT_STORYBOOK);
  return {
    name: name || 'storybook-static',
    files,
    components: components(parseIndex(await index.text())),
  };
}

/** Captures each chosen component in the build's frame. */
async function captureAll(
  files: Folder,
  chosen: readonly { component: StoryComponent; story: string }[],
): Promise<Captured[]> {
  // Only the chosen stories' files come along; a story the index gives no file for takes all.
  const paths = chosen.map(
    ({ component, story }) => component.stories.find((s) => s.id === story)?.importPath,
  );
  const frame = await StoryFrame.open(
    files,
    paths.every((p) => p !== undefined) ? [...new Set(paths)] : undefined,
  );
  try {
    const out: Captured[] = [];
    for (const { component, story } of chosen) {
      const prepared = await frame.select(story);
      const base = await frame.capture();
      let renders = 1;
      const variants: Captured['variants'] = [];
      const texts: Captured['texts'] = [];
      for (const [arg, argType] of Object.entries(prepared.argTypes)) {
        const current = prepared.args[arg];
        if (isTextArg(argType, current)) {
          texts.push({ prop: propName(arg), value: current });
          continue;
        }
        const values = variantValues(argType);
        if (!values) continue;
        const baseValue = current === undefined ? (values[0] ?? '') : String(current);
        const captured: { value: string; capture: typeof base }[] = [];
        for (const value of values) {
          if (value === baseValue || renders >= MAX_RENDERS) continue;
          const typed = argType.type?.name === 'boolean' ? value === 'true' : value;
          await frame.update(story, { [arg]: typed });
          captured.push({ value, capture: await frame.capture() });
          renders++;
        }
        if (captured.length) {
          await frame.reset(story);
          variants.push({ prop: propName(arg), base: baseValue, values: captured });
        }
      }
      out.push({ title: component.title, name: component.name, story, base, variants, texts });
    }
    return out;
  } finally {
    frame.close();
  }
}

/** The message when the tab had no room for every custom property as a token. */
export const tokensLeftOut = (n: number) =>
  `${n} ${n === 1 ? 'custom property was' : 'custom properties were'} not made ${n === 1 ? 'a token' : 'tokens'}: a tab holds at most ${MAX_TOKENS} tokens.`;

function StorybookDialog({ session, close }: { session: CanvasSession; close: () => void }) {
  const sources = storybookSources(session.canvas);
  const [picked, setPicked] = useState<Picked>();
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [stories, setStories] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [sync, setSync] = useState<SourceRecord>();
  const input = useRef<HTMLInputElement>(null);

  const run = async (
    files: Picked,
    list: readonly { component: StoryComponent; story: string }[],
    previous: SourceRecord | undefined,
  ) => {
    setBusy(true);
    setError(undefined);
    try {
      const captured = await captureAll(files.files, list);
      const written = await importBatch(session.canvas, files.name, captured, previous, newId);
      session.applyOrThrow(written.ops);
      close();
      if (written.tokensLeftOut > 0)
        showToast(tokensLeftOut(written.tokensLeftOut), session.editor);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const pick = (record?: SourceRecord) => {
    setSync(record);
    input.current?.click();
  };

  const onFolder = async (list: FileList | null) => {
    if (!list?.length) return;
    let folder: Picked;
    try {
      folder = await readFolder(list);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return;
    }
    setError(undefined);
    const previous = sync ?? sources.find((s) => s.folder === folder.name);
    if (sync) {
      // Sync: what was picked then, at its story.
      const list2 = sync.components.flatMap((r) => {
        const component = folder.components.find((c) => c.title === r.title);
        if (!component) return [];
        const story = component.stories.some((s) => s.id === r.story) ? r.story : component.base;
        return [{ component, story }];
      });
      await run(folder, list2, previous);
      return;
    }
    setPicked(folder);
    setChosen(new Set());
    setStories(Object.fromEntries(folder.components.map((c) => [c.title, c.base])));
  };

  const open = picked?.components ?? [];
  const selectable = open.slice(0, MAX_COMPONENTS);
  const all = selectable.length > 0 && selectable.every((c) => chosen.has(c.title));
  const previous = picked && sources.find((s) => s.folder === picked.name);

  return (
    <RibbonDialog
      title="Storybook"
      className={`${DIALOG} as-dialog sb-dialog`}
      close={close}
      action={busy ? 'Importing…' : 'Import'}
      disabled={busy || session.viewing || !picked || chosen.size === 0}
      submit={() => {
        if (!picked) return;
        const list = open
          .filter((c) => chosen.has(c.title))
          .map((component) => ({ component, story: stories[component.title] ?? component.base }));
        void run(picked, list, previous);
      }}
    >
      <input
        ref={(el) => {
          input.current = el;
          el?.setAttribute('webkitdirectory', '');
        }}
        hidden
        type="file"
        aria-label="Storybook folder"
        onChange={(e) => {
          const files = e.currentTarget.files;
          void onFolder(files).finally(() => {
            if (input.current) input.current.value = '';
          });
        }}
      />
      <div className="sb-actions">
        <button type="button" disabled={busy} onClick={() => pick()}>
          Choose Folder…
        </button>
        {sources.map((s) => (
          <button
            key={s.id}
            type="button"
            disabled={busy || session.viewing}
            onClick={() => pick(s)}
          >
            {`Sync from ${s.folder}`}
          </button>
        ))}
      </div>
      {error ? (
        <p className="as-dialog-text" role="alert">
          {error}
        </p>
      ) : null}
      {picked ? (
        <>
          <Check
            label="Select All"
            checked={all}
            disabled={!selectable.length || busy}
            onChange={(on) => setChosen(new Set(on ? selectable.map((c) => c.title) : []))}
          />
          <ul className="sb-list" aria-label="Storybook components">
            {open.map((c, i) => (
              <li key={c.title}>
                <Check
                  label={c.name}
                  checked={chosen.has(c.title)}
                  disabled={busy || i >= MAX_COMPONENTS}
                  onChange={(on) =>
                    setChosen((before) => {
                      const next = new Set(before);
                      if (on) next.add(c.title);
                      else next.delete(c.title);
                      return next;
                    })
                  }
                />
                <Select
                  title={`${c.name} story`}
                  value={stories[c.title] ?? c.base}
                  options={c.stories.map((s) => ({ value: s.id, label: s.name }))}
                  disabled={busy}
                  onChoose={(story) => setStories((before) => ({ ...before, [c.title]: story }))}
                />
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </RibbonDialog>
  );
}
