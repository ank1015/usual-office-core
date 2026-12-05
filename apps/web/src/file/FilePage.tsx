import { type Workbook } from '@usual-office/core';
import { useEffect, useRef, useState } from 'react';

import { AccountButton } from '../account/AccountButton.tsx';
import { useAccount } from '../account/account.ts';
import { hrefOf } from '../route.ts';
import { SheetEditor } from '../sheet/SheetEditor.tsx';
import { openFile, type SheetFile, type UploadFile } from '../storage.ts';
import type { Sync } from '../sync/session.ts';
import { ServerSession } from '../sync/stored.ts';
import { TabSession } from '../sync/tabs.ts';
import { opening } from './opening.ts';
import { openServerId } from './serverId.ts';
import { downloadFile } from './transfer.ts';

export function FilePage({ id }: { id: string }) {
  // Signed in from the prompt shown when there is no such file: opened afresh.
  const [attempt, setAttempt] = useState(0);
  return <OpenedFile key={attempt} id={id} retry={() => setAttempt((n) => n + 1)} />;
}

function OpenedFile({ id, retry }: { id: string; retry: () => void }) {
  const [opened, setOpened] = useState<
    | { file: SheetFile; workbook: Workbook; replayed: number; sync: Sync | undefined }
    | { file: UploadFile }
    | { error: string; signIn?: boolean }
  >();
  const [downloadError, setDownloadError] = useState<string>();
  useEffect(() => {
    let live = true;
    let workbook: Workbook | undefined;
    let tabs: TabSession | undefined;
    let sync: Sync | undefined;
    void (async () => {
      // Joined before the file is read: a tab that holds the order then reads all there is.
      tabs = await TabSession.join(id);
      // Closed meanwhile: the cleanup below has run, and left nothing.
      if (!live) return void tabs?.leave();
      const found = await openFile(id);
      if (!live) return void tabs?.leave();
      if (found === undefined) {
        // Maybe a server file's ID, as an agent's link gives it.
        void tabs?.leave();
        tabs = undefined;
        const opens = await openServerId(id);
        if (!live) return;
        // Replaced, so that Back goes where the link was followed from.
        if ('id' in opens) return location.replace(hrefOf({ page: 'sheet', id: opens.id }));
        return setOpened({
          error: 'There is no such file.',
          signIn: opens.missing === 'signed out',
        });
      }
      const { file, changes } = found;
      if (file.kind === 'upload') return setOpened({ file });
      const copySeq = file.seq ?? 0;
      const last = file.lastSeq ?? copySeq;
      const holds = tabs === undefined || tabs.state.role === 'order';
      if (file.server !== undefined) {
        // On a server: the tab that holds the file's lock keeps its copy.
        const session = new ServerSession({ ...file, server: file.server }, changes, holds);
        workbook = session.view;
        sync = session;
        setOpened({ file, workbook, replayed: 0, sync });
        return;
      }
      workbook = opening(file.content, changes);
      if (tabs !== undefined) {
        tabs.opened(
          holds
            ? {
                role: 'order',
                base: last,
                log: changes.map((envelope, i) => ({ seq: copySeq + i + 1, envelope })),
              }
            : { role: 'device', confirmed: opening(file.content, changes), seq: last },
        );
        sync = tabs;
      }
      setOpened({ file, workbook, replayed: holds ? changes.length : 0, sync });
    })().catch((cause: unknown) => {
      if (live) setOpened({ error: cause instanceof Error ? cause.message : String(cause) });
    });
    return () => {
      live = false;
      const closing = [sync, tabs].filter((s, i, all) => s !== undefined && all.indexOf(s) === i);
      for (const session of closing) void session?.leave();
      workbook?.free();
    };
  }, [id]);

  if (opened === undefined) return null;
  if ('error' in opened) {
    return (
      <main className="missing">
        <p role="alert">{opened.error}</p>
        {opened.signIn === true && <SignInToOpen signedIn={retry} />}
        <a href={hrefOf({ page: 'workspace' })}>Back to the workspace</a>
      </main>
    );
  }
  if ('workbook' in opened) {
    return (
      <SheetEditor
        file={opened.file}
        workbook={opened.workbook}
        replayed={opened.replayed}
        sync={opened.sync}
      />
    );
  }
  const { file } = opened;
  return (
    <main className="missing">
      <a href={hrefOf({ page: 'workspace' })}>Back to files</a>
      <h1>{file.name} can't be opened yet</h1>
      <button
        type="button"
        onClick={() => {
          setDownloadError(undefined);
          void downloadFile(file.id).catch((cause: unknown) =>
            setDownloadError(cause instanceof Error ? cause.message : String(cause)),
          );
        }}
      >
        Download
      </button>
      {downloadError !== undefined && <p role="alert">{downloadError}</p>}
    </main>
  );
}

/** Signed out, a file of the server's may be the account's: signing in opens it. */
function SignInToOpen({ signedIn }: { signedIn: () => void }) {
  const account = useAccount();
  // Only on signing in here: an account this browser last saw may be signed out on the server.
  const seen = useRef(account);
  useEffect(() => {
    if (seen.current === undefined && account !== undefined) signedIn();
    seen.current = account;
  }, [account, signedIn]);
  return (
    <section className="missing-sign-in" aria-label="Sign in">
      <p>If this file was shared with you, sign in to open it.</p>
      <AccountButton />
    </section>
  );
}
