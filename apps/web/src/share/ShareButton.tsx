// The Share button, where Excel for the web has it: the right end of the tab row. Signed out it
// opens Sign in; a spreadsheet only in this browser is backed up to the account first, then the
// Share dialog opens.

import { useState } from 'react';

import { SignInDialog } from '../account/AccountButton.tsx';
import { useAccount } from '../account/account.ts';
import { useFileInfo } from '../sheet/fileInfo.ts';
import { Icon } from '../sheet/ribbon/Icon.tsx';
import { readSheet, type ServerLink } from '../storage.ts';
import { backUp } from '../sync/serverFiles.ts';
import { problemOf, ProblemDialog, ShareDialog } from './ShareDialog.tsx';
import './share.css';

/** Excel's people icon, 16px, in the button's white. */
export function PeopleIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <g fill="none" stroke="currentColor" strokeWidth="1">
        <circle cx="5.5" cy="4.5" r="2" />
        <circle cx="11" cy="5" r="1.5" />
        <path d="M1.5 13.5v-2a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2z" />
        <path d="M10.5 9.5h2a2 2 0 0 1 2 2v1.5h-3.5" />
      </g>
    </svg>
  );
}

type Open =
  | { kind: 'sign-in' }
  | { kind: 'share'; server: ServerLink }
  | { kind: 'problem'; message: string };

export function ShareButton({ afterClose }: { afterClose?: () => void }) {
  const info = useFileInfo();
  const account = useAccount();
  const [open, setOpen] = useState<Open>();
  const [busy, setBusy] = useState(false);
  if (info === undefined) return null;
  const close = () => {
    setOpen(undefined);
    afterClose?.();
  };

  async function share() {
    if (info === undefined) return;
    if (account === undefined) {
      setOpen({ kind: 'sign-in' });
      return;
    }
    setBusy(true);
    try {
      const { file } = await readSheet(info.id);
      if (file.kind !== 'sheet') return;
      if (file.server !== undefined) {
        setOpen({ kind: 'share', server: file.server });
        return;
      }
      // Backed up as it is saved: a change not saved yet is one to send after.
      const backed = await backUp(file);
      if (!backed.ok) setOpen({ kind: 'problem', message: problemOf(backed.error) });
      else if (backed.value.file.server !== undefined) {
        setOpen({ kind: 'share', server: backed.value.file.server });
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className="x-share"
        aria-haspopup="dialog"
        disabled={busy}
        onPointerDown={(e) => e.preventDefault()}
        onClick={() => void share()}
      >
        <PeopleIcon />
        Share
        <Icon icon="chevron-down" size={12} />
      </button>
      {open !== undefined && (
        <div className="account share-host">
          {open.kind === 'sign-in' && <SignInDialog close={close} />}
          {open.kind === 'share' && (
            <ShareDialog fileId={open.server.id} name={info.name} close={close} />
          )}
          {open.kind === 'problem' && (
            <ProblemDialog title="Share" message={open.message} close={close} />
          )}
        </div>
      )}
    </>
  );
}
