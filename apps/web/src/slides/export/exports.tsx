// A slides tab's File › Export › This Presentation and Print (SLIDES-TAB-005): the template, the
// print preview for PDF and Print, and Export Pictures for PNG and JPEG.
import { zipFiles } from '../../canvas/io/zip.ts';
import { openDialog } from '../../editor/ribbon/hosts.tsx';
import { showToast } from '../../editor/toast.tsx';
import type { SlidesBook } from '../slidesBook.ts';
import type { SlidesView } from '../view.ts';
import { mainView } from '../views/mode.ts';
import { decodeImages, fontsReady, paintPage, slidePage } from './pages.ts';
import { ExportPictures, type PictureChoice } from './Pictures.tsx';
import { SlidesPrintPreview } from './PrintPreview.tsx';

export type SlidesExport = {
  pptx: () => void;
  potx: () => void;
  pdf: () => void;
  png: () => void;
  jpg: () => void;
  print: () => void;
};

const report = (cause: unknown) =>
  showToast(cause instanceof Error ? cause.message : 'The export failed.');

const TYPES = {
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  potx: 'application/vnd.openxmlformats-officedocument.presentationml.template',
} as const;

export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** The tab's exports, for the File menu. */
export function slidesExports(
  book: SlidesBook,
  view: SlidesView,
  name: () => string,
  pptx: () => void,
): SlidesExport {
  const tab = () => name() || 'Presentation';
  const preview = () =>
    openDialog((close) => <SlidesPrintPreview book={book} name={tab()} close={close} />);
  const pictures = (format: 'png' | 'jpg') =>
    openDialog((close) => (
      <ExportPictures
        format={format}
        close={close}
        save={(choice) => void savePictures(book, view, tab(), format, choice).catch(report)}
      />
    ));
  return {
    pptx,
    potx: () => {
      try {
        const bytes = book.deck.toPptx({ format: 'potx' });
        download(new Blob([bytes.slice()], { type: TYPES.potx }), `${tab()}.potx`);
      } catch (error) {
        report(error);
      }
    },
    pdf: preview,
    print: preview,
    png: () => pictures('png'),
    jpg: () => pictures('jpg'),
  };
}

/** Pictures of the shown slide or of every slide, at `width` px. */
async function savePictures(
  book: SlidesBook,
  view: SlidesView,
  tab: string,
  format: 'png' | 'jpg',
  choice: PictureChoice,
) {
  await fontsReady();
  const image = await decodeImages(book);
  const summary = book.deck.summary();
  const type = format === 'png' ? 'image/png' : 'image/jpeg';
  const scale = choice.width / summary.width;
  const draw = async (slide: string) => {
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(summary.width * scale);
    canvas.height = Math.round(summary.height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('The picture could not be drawn.');
    if (format === 'jpg') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    paintPage(ctx, slidePage(book, slide), scale, image);
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, type, 0.92));
    if (!blob) throw new Error('The picture could not be drawn.');
    return blob;
  };
  if (choice.slides === 'current') {
    const shown = mainView(view).state.slide ?? summary.slides[0]?.id;
    const index = summary.slides.findIndex((s) => s.id === shown);
    if (!shown || index < 0) return;
    download(await draw(shown), `${tab} - Slide ${index + 1}.${format}`);
    return;
  }
  const entries = [];
  for (const s of summary.slides)
    entries.push({
      name: `Slide${s.index + 1}.${format}`,
      bytes: new Uint8Array(await (await draw(s.id)).arrayBuffer()),
    });
  download(new Blob([zipFiles(entries).slice()], { type: 'application/zip' }), `${tab}.zip`);
}
