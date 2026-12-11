import { useRef, useState, useSyncExternalStore } from 'react';
import { Artwork, DocumentMark } from './Artwork.tsx';
import { localDay, openDates, subscribeToLocalDay } from './display.ts';
import { MenuButton } from './MenuButton.tsx';

export type DocumentRow = {
  id: string;
  name: string;
  opened: number;
  docs: Pick<
    import('@usual-office/session/indexeddb').FileRecord,
    'id' | 'name' | 'sheet' | 'kind'
  >[];
};

type Actions = {
  /** Opens the workbook. */
  open: (file: DocumentRow) => void;
  /** The address a workbook's link goes to, for opening it in another tab. */
  href: (file: DocumentRow) => string;
  rename: (file: DocumentRow, name: string) => void;
  download: (file: DocumentRow) => void;
  remove: (file: DocumentRow) => void;
};

function selectName(input: HTMLInputElement | null) {
  input?.focus();
  input?.select();
}

function FileEntry({
  file,
  date,
  actions,
  onPrefetch,
}: {
  file: DocumentRow;
  date: string;
  actions: Actions;
  onPrefetch?: (file: DocumentRow) => void;
}) {
  const [renaming, setRenaming] = useState(false);
  const refocus = useRef(false);

  const name = renaming ? (
    <input
      ref={selectName}
      className="file-name"
      aria-label="Workbook name"
      defaultValue={file.name}
      onBlur={() => setRenaming(false)}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || (e.key !== 'Escape' && e.key !== 'Enter')) return;
        e.preventDefault();
        refocus.current = true;
        setRenaming(false);
        const next = e.currentTarget.value;
        if (e.key === 'Enter' && next.trim() !== '' && next !== file.name)
          actions.rename(file, next);
      }}
    />
  ) : (
    <a
      href={actions.href(file)}
      onClick={(e) => {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        actions.open(file);
      }}
      onPointerEnter={onPrefetch ? () => onPrefetch(file) : undefined}
      onFocus={onPrefetch ? () => onPrefetch(file) : undefined}
      ref={(link) => {
        if (link !== null && refocus.current) {
          refocus.current = false;
          link.focus();
        }
      }}
    >
      {file.name}
    </a>
  );
  const menu = (
    <MenuButton
      label={`More actions for ${file.name}`}
      menuLabel={`Actions for ${file.name}`}
      className="icon-button"
      items={[
        { label: 'Open', icon: 'open', action: () => actions.open(file) },
        { label: 'Rename', icon: 'rename', action: () => setRenaming(true) },
        {
          label: 'Download',
          icon: 'download',
          action: () => actions.download(file),
        },
        { label: 'Delete', icon: 'delete', action: () => actions.remove(file), danger: true },
      ]}
    >
      <Artwork name="dots" />
    </MenuButton>
  );

  return (
    <tr>
      <td>
        <div className="book-name">
          <DocumentMark />
          {name}
        </div>
      </td>
      <td className="metadata">{date}</td>
      <td className="row-action">{menu}</td>
    </tr>
  );
}

export function FileList({
  files,
  actions,
  onPrefetch,
}: {
  files: DocumentRow[];
  actions: Actions;
  onPrefetch?: (file: DocumentRow) => void;
}) {
  const today = useSyncExternalStore(subscribeToLocalDay, localDay);
  const format = openDates(new Date(today), navigator.languages);
  return (
    <table aria-label="Workbooks">
      <colgroup>
        <col className="name" />
        <col className="opened" />
        <col />
      </colgroup>
      <thead>
        <tr>
          <th scope="col">Name</th>
          <th scope="col">Last opened</th>
          <th scope="col" aria-label="Actions" />
        </tr>
      </thead>
      <tbody>
        {files.map((file) => (
          <FileEntry
            key={file.id}
            file={file}
            date={format(file.opened)}
            actions={actions}
            {...(onPrefetch && { onPrefetch })}
          />
        ))}
      </tbody>
    </table>
  );
}
