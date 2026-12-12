import artwork from './artwork.svg?no-inline';

export type Mark =
  | 'search'
  | 'plus'
  | 'import'
  | 'caret'
  | 'dots'
  | 'open'
  | 'rename'
  | 'copy'
  | 'download'
  | 'delete'
  | 'x'
  | 'start-document'
  | 'empty-book';

export function Artwork({ name }: { name: Mark }) {
  return (
    <svg className="icon" aria-hidden="true">
      <use href={`${artwork}#${name}`} />
    </svg>
  );
}

export function DocumentMark() {
  return (
    <span className="book-mark">
      <Artwork name="start-document" />
    </span>
  );
}
