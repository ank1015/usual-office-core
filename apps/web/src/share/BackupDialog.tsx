// Backing up on signing in: the browser's spreadsheets that are not on the server yet, asked
// once per account on this device which of them go to it.

import { useState } from 'react';

import { AccountDialog } from '../account/AccountButton.tsx';
import type { SheetFile } from '../storage.ts';
import { backUp } from '../sync/serverFiles.ts';
import { problemOf } from './ShareDialog.tsx';
import './share.css';

const askedKey = (accountId: string) => `usual-office.backup-asked.${accountId}`;

/** Whether this device has asked the account which files to back up. */
export function askedToBackUp(accountId: string): boolean {
  try {
    return localStorage.getItem(askedKey(accountId)) !== null;
  } catch {
    // Storage refused: not asked again on this page, as the dialog is not shown twice.
    return false;
  }
}

function rememberAsked(accountId: string) {
  try {
    localStorage.setItem(askedKey(accountId), String(Date.now()));
  } catch {
    // As above.
  }
}

export function BackupDialog({
  accountId,
  files,
  backedUp,
  close,
}: {
  accountId: string;
  files: SheetFile[];
  /** Each file once it is backed up, marked as the server's. */
  backedUp: (file: SheetFile) => void;
  close: () => void;
}) {
  const [chosen, setChosen] = useState(() => new Set(files.map(({ id }) => id)));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const done = () => {
    rememberAsked(accountId);
    close();
  };

  async function backUpChosen() {
    // Asked: the dialog goes once the last chosen file is backed up, before this ends.
    rememberAsked(accountId);
    setBusy(true);
    setProblem(undefined);
    for (const file of files) {
      if (!chosen.has(file.id)) continue;
      const answer = await backUp(file);
      if (!answer.ok) {
        setBusy(false);
        setProblem(problemOf(answer.error));
        return;
      }
      backedUp(answer.value.file);
      setChosen((now) => {
        const next = new Set(now);
        next.delete(file.id);
        return next;
      });
    }
    setBusy(false);
    done();
  }

  return (
    <div className="account share-host">
      <AccountDialog title="Back up your files" close={done} onSubmit={() => void backUpChosen()}>
        <ul className="backup-files" aria-label="Files">
          {files.map((file) => (
            <li key={file.id}>
              <label>
                <input
                  type="checkbox"
                  checked={chosen.has(file.id)}
                  disabled={busy}
                  onChange={(e) => {
                    const on = e.currentTarget.checked;
                    setChosen((now) => {
                      const next = new Set(now);
                      if (on) next.add(file.id);
                      else next.delete(file.id);
                      return next;
                    });
                  }}
                />
                {file.name}
              </label>
            </li>
          ))}
        </ul>
        {problem !== undefined && (
          <p className="account-error" role="alert">
            {problem}
          </p>
        )}
        <div className="account-buttons">
          <button type="button" disabled={busy} onClick={done}>
            Not now
          </button>
          <button type="submit" className="primary" disabled={busy || chosen.size === 0}>
            Back up
          </button>
        </div>
      </AccountDialog>
    </div>
  );
}
