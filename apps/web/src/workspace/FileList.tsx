import { useRef, useState, useSyncExternalStore } from 'react';
import { hrefOf, navigate } from '../route.ts';
import { type FileRecord } from '../storage.ts';
import type { ServerFile } from '../sync/serverFiles.ts';
import { Artwork, WorkbookMark } from './Artwork.tsx';
import { localDay, openDates, subscribeToLocalDay } from './display.ts';
import { MenuButton } from './MenuButton.tsx';

export type WorkbookRow = {
  id: string;
  name: string;
  opened: number;
  sequence: number;
  shared: boolean;
  owner?: string | undefined;
} & ({ local: FileRecord; remote?: never } | { remote: ServerFile; local?: never });

type Actions = {
  rename: (file: WorkbookRow, name: string) => void;
  copy: (file: WorkbookRow) => void;
  download: (file: WorkbookRow) => void;
  remove: (file: WorkbookRow) => void;
};

function selectName(input: HTMLInputElement | null) {
  input?.focus();
  input?.select();
}

function FileEntry({ file, date, actions }: { file: WorkbookRow; date: string; actions: Actions }) {
  const [renaming, setRenaming] = useState(false);
  const refocus = useRef(false);
  const route = { page: file.local?.kind === 'upload' ? 'file' : 'sheet', id: file.id } as const;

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
      href={hrefOf(route)}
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
        { label: 'Open', icon: 'open', action: () => navigate(route) },
        { label: 'Rename', icon: 'rename', action: () => setRenaming(true) },
        { label: 'Make a copy', icon: 'copy', action: () => actions.copy(file) },
        { label: 'Download', icon: 'download', action: () => actions.download(file) },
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
          <WorkbookMark />
          {name}
        </div>
      </td>
      <td className="metadata">
        {file.shared ? (file.owner ? `Shared by ${file.owner}` : 'Shared') : 'Owned'}
      </td>
      <td className="metadata">{date}</td>
      <td className="row-action">{menu}</td>
    </tr>
  );
}

export function FileList({ files, actions }: { files: WorkbookRow[]; actions: Actions }) {
  const today = useSyncExternalStore(subscribeToLocalDay, localDay);
  const format = openDates(new Date(today), navigator.languages);
  return (
    <table aria-label="Workbooks">
      <colgroup>
        <col className="name" />
        <col className="type" />
        <col className="opened" />
        <col />
      </colgroup>
      <thead>
        <tr>
          <th scope="col">Name</th>
          <th scope="col">Type</th>
          <th scope="col">Last opened</th>
          <th scope="col" aria-label="Actions" />
        </tr>
      </thead>
      <tbody>
        {files.map((file) => (
          <FileEntry key={file.id} file={file} date={format(file.opened)} actions={actions} />
        ))}
      </tbody>
    </table>
  );
}
