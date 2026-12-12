// A slides tab's File › Export › This Presentation and Print (SLIDES-TAB-005), as PowerPoint for
// the web's: the .pptx, Download as PDF and the three prints through the browser's print, and
// Export to images, every slide a PNG in a .zip.
import { zipFiles } from '../../canvas/io/zip.ts';
import { openDialog } from '../../editor/ribbon/hosts.tsx';
import { showToast } from '../../editor/toast.tsx';
import type { SlidesBook } from '../slidesBook.ts';
import { decodeImages, fontsReady, type Layout, paintPage, slidePage } from './pages.ts';
import { SlidesPrint } from './Print.tsx';

export type SlidesExport = {
  pptx: () => void;
  pdf: () => void;
  images: () => void;
  print: (layout?: Layout) => void;
};

const reportIn = (book: SlidesBook) => (cause: unknown) =>
  showToast(cause instanceof Error ? cause.message : 'The export failed.', book.editor);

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
  name: () => string,
  pptx: () => void,
): SlidesExport {
  const tab = () => name() || 'Presentation';
  const print = (layout: Layout = 'slides') =>
    openDialog(
      (close) => <SlidesPrint book={book} name={tab()} layout={layout} close={close} />,
      book.editor,
    );
  return {
    pptx,
    pdf: () => print('slides'),
    print,
    images: () => void saveImages(book, tab()).catch(reportIn(book)),
  };
}

/** Every slide as a PNG at 1920 px wide, Slide1.png and on, in `<name>.zip`. */
async function saveImages(book: SlidesBook, tab: string) {
  await fontsReady();
  const image = await decodeImages(book);
  const summary = book.deck.summary();
  const scale = 1920 / summary.width;
  // Each slide is painted in turn; the PNGs are encoded meanwhile, off the main thread.
  const entries = [];
  for (const s of summary.slides) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(summary.width * scale);
    canvas.height = Math.round(summary.height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('The picture could not be drawn.');
    paintPage(ctx, slidePage(book, s.id), scale, image);
    entries.push(
      new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png')).then(async (blob) => {
        if (!blob) throw new Error('The picture could not be drawn.');
        return { name: `Slide${s.index + 1}.png`, bytes: new Uint8Array(await blob.arrayBuffer()) };
      }),
    );
  }
  const files = await Promise.all(entries);
  download(new Blob([zipFiles(files).slice()], { type: 'application/zip' }), `${tab}.zip`);
}
