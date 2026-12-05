// A file shared by a link (`#/link/<token>`): asks the name to be known by (remembered for the
// next link), opens the link as a guest of its file, brings the file to this browser as a
// spreadsheet marked as the server's, and opens it. No account is needed.

import { useState } from 'react';

import { AccountDialog } from '../account/AccountButton.tsx';
import { hrefOf } from '../route.ts';
import { keepFromServer, openLink } from '../sync/serverFiles.ts';
import './share.css';

const NAME_KEY = 'usual-office.guest-name';

function rememberedName(): string {
  try {
    return localStorage.getItem(NAME_KEY) ?? '';
  } catch {
    return '';
  }
}

function messageOf(error: string): string {
  switch (error) {
    case 'offline':
      return "You're offline. Connect to the internet to open this link.";
    case 'not_found':
    case 'no_access':
      return "This link doesn't work. Ask the file's owner for a new one.";
    case 'invalid_name':
      return 'Enter your name.';
    case 'too_many_requests':
      return 'Too many tries. Try again later.';
    default:
      return "This file can't be opened right now. Try again later.";
  }
}

export function LinkPage({ token }: { token: string }) {
  const [name, setName] = useState(rememberedName);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();

  async function open() {
    const typed = name.trim();
    if (typed === '') {
      setProblem(messageOf('invalid_name'));
      return;
    }
    setBusy(true);
    setProblem(undefined);
    try {
      localStorage.setItem(NAME_KEY, typed);
    } catch {
      // Not remembered: asked again next time.
    }
    const answer = await openLink(token, typed);
    if (!answer.ok) {
      setBusy(false);
      setProblem(messageOf(answer.error));
      return;
    }
    try {
      const kept = await keepFromServer(answer.value.file, answer.value.role);
      // Replaced, so that going back does not open the link again.
      location.replace(hrefOf({ page: 'sheet', id: kept.id }));
    } catch (cause) {
      setBusy(false);
      setProblem(messageOf(cause instanceof Error ? cause.message : 'unavailable'));
    }
  }

  return (
    <main className="link-page">
      <div className="account share-host">
        <AccountDialog
          title="Open a shared file"
          close={() => location.replace(hrefOf({ page: 'workspace' }))}
          onSubmit={() => void open()}
        >
          <label className="account-field">
            <span>Your name</span>
            <input
              autoComplete="name"
              value={name}
              maxLength={60}
              aria-invalid={problem !== undefined || undefined}
              onChange={(e) => setName(e.currentTarget.value)}
            />
          </label>
          {problem !== undefined && (
            <p className="account-error" role="alert">
              {problem}
            </p>
          )}
          <div className="account-buttons">
            <button type="submit" className="primary" disabled={busy}>
              Open
            </button>
          </div>
        </AccountDialog>
      </div>
    </main>
  );
}
