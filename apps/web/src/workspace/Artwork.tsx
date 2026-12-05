import artwork from './artwork.svg?no-inline';

export type Mark =
  | 'search'
  | 'plus'
  | 'import'
  | 'caret'
  | 'workbook'
  | 'dots'
  | 'open'
  | 'rename'
  | 'copy'
  | 'download'
  | 'delete'
  | 'x'
  | 'start-sheet'
  | 'start-document'
  | 'start-page'
  | 'empty-book';

export function Artwork({ name }: { name: Mark }) {
  return (
    <svg className="icon" aria-hidden="true">
      <use href={`${artwork}#${name}`} />
    </svg>
  );
}

export function WorkbookMark() {
  return (
    <span className="book-mark">
      <Artwork name="workbook" />
    </span>
  );
}
