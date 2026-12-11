// Video (CANVAS-EDIT-033): with `video`s picked, Replace…, the poster, Autoplay, Loop, Muted and
// Controls, and the fit. Each change is one batch over the picked videos.
import { showToast } from '../../editor/toast.tsx';
import { pickFile, VIDEOS } from '../io/importCommands.ts';
import { Check, FieldGrid, IconButton, Section, Select } from '../ui/index.ts';
import {
  setFlag,
  setPoster,
  replaceVideo,
  VIDEO_FITS,
  VIDEO_FLAGS,
  videoAttributes,
} from './video.ts';
import { shared, type Writer } from './writer.ts';
import type { EditController } from '../edit/controller.ts';

const PICTURES = 'image/png,image/jpeg,image/gif,image/webp,image/avif';

/** Runs a file change, saying why when the file is refused. */
async function guarded(edit: EditController, run: () => Promise<unknown>): Promise<void> {
  try {
    await run();
  } catch (error) {
    showToast(error instanceof Error ? error.message : String(error), edit.session.editor);
  }
}

export function VideoSection({ writer }: { writer: Writer }) {
  const { edit, frame, infos, ids, disabled } = writer;
  if (infos.length === 0 || !infos.every((i) => i.tag === 'video')) return null;
  const targets = infos.map((i) => i.id).filter((id) => ids.includes(id));
  const attrs = targets.map((id) => videoAttributes(edit, frame, id));
  const poster = attrs.some((a) => a.has('poster'));
  const fit = shared(infos, (i) => i.objectFit ?? 'contain');
  const one = targets.length === 1 ? targets[0] : undefined;
  return (
    <Section
      title="Video"
      actions={
        <IconButton
          icon="design:replace"
          label="Replace video"
          disabled={disabled || !one}
          onClick={() =>
            void guarded(edit, async () => {
              const file = await pickFile(VIDEOS, 'Video');
              if (file && one) await replaceVideo(edit, frame, one, file);
            })
          }
        />
      }
    >
      <div className="cv-de-row" data-trailing="">
        <Select
          title="Video sizing"
          value={fit}
          options={VIDEO_FITS}
          disabled={disabled}
          onChange={(value) => writer.set({ 'object-fit': value, 'object-position': null })}
        />
        <div className="cv-de-buttons">
          <IconButton
            icon="design:plus"
            label="Choose poster"
            disabled={disabled}
            onClick={() =>
              void guarded(edit, async () => {
                const file = await pickFile(PICTURES, 'Poster');
                if (file) await setPoster(edit, frame, targets, file);
              })
            }
          />
          <IconButton
            icon="design:minus"
            label="Remove poster"
            disabled={disabled || !poster}
            onClick={() => void guarded(edit, () => setPoster(edit, frame, targets, null))}
          />
        </div>
      </div>
      <FieldGrid>
        {VIDEO_FLAGS.map(([flag, label]) => (
          <Check
            key={flag}
            label={label}
            checked={attrs.length > 0 && attrs.every((a) => a.has(flag))}
            disabled={disabled}
            onChange={(checked) => setFlag(edit, frame, targets, flag, checked)}
          />
        ))}
      </FieldGrid>
    </Section>
  );
}
