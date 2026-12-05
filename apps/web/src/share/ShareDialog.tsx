// The Share dialog, in Excel's style: invite people by email as editors or viewers, the people
// with access (each with their role, or removed), and the link anyone can open, on or off, with
// its role, to copy. Only the owner changes any of it; others see who has access.

import { useEffect, useState } from 'react';

import { AccountDialog } from '../account/AccountButton.tsx';
import { Icon } from '../sheet/ribbon/Icon.tsx';
import {
  type Answer,
  getSharing,
  invite,
  linkUrl,
  revokeLink,
  setAccess,
  setLink,
  type ShareRole,
  type Sharing,
} from '../sync/serverFiles.ts';

/** What the app says for a reason the server gave. */
export function problemOf(error: string): string {
  switch (error) {
    case 'offline':
      return "You're offline. Connect to the internet to share.";
    case 'signed_out':
      return 'Sign in to share.';
    case 'invalid_email':
      return 'Enter a valid email address.';
    case 'too_large':
      return 'This file is too large to share.';
    case 'too_many_files':
      return 'Your account has too many files.';
    case 'not_found':
      return "This file isn't available.";
    case 'forbidden':
      return 'Only the owner can change who has access.';
    default:
      return "Sharing isn't available right now. Try again later.";
  }
}

export function ProblemDialog({
  title,
  message,
  close,
}: {
  title: string;
  message: string;
  close: () => void;
}) {
  return (
    <AccountDialog title={title} close={close}>
      <p className="account-error" role="alert">
        {message}
      </p>
      <div className="account-buttons">
        <button type="button" className="primary" onClick={close}>
          OK
        </button>
      </div>
    </AccountDialog>
  );
}

const ROLES: [ShareRole, string][] = [
  ['edit', 'Can edit'],
  ['view', 'Can view'],
];

function RoleSelect({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: ShareRole;
  disabled?: boolean;
  onChange: (role: ShareRole) => void;
}) {
  return (
    <select
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.currentTarget.value === 'view' ? 'view' : 'edit')}
    >
      {ROLES.map(([role, text]) => (
        <option key={role} value={role}>
          {text}
        </option>
      ))}
    </select>
  );
}

export function ShareDialog({
  fileId,
  name,
  close,
}: {
  fileId: string;
  name: string;
  close: () => void;
}) {
  const [sharing, setSharing] = useState<Sharing>();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<ShareRole>('edit');
  const [linkRole, setLinkRole] = useState<ShareRole>('view');
  const [url, setUrl] = useState<string>();
  const [copied, setCopied] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void getSharing(fileId).then((answer) => {
      if (!live) return;
      if (answer.ok) {
        setSharing(answer.value);
        if (answer.value.link != null) setLinkRole(answer.value.link.role);
      } else setProblem(problemOf(answer.error));
    });
    return () => {
      live = false;
    };
  }, [fileId]);

  async function run(action: () => Promise<Answer<Sharing>>) {
    setBusy(true);
    setProblem(undefined);
    const answer = await action();
    setBusy(false);
    if (answer.ok) setSharing(answer.value);
    else setProblem(problemOf(answer.error));
    return answer.ok;
  }

  // The owner is the one given the link's setting.
  const owner = sharing !== undefined && 'link' in sharing;
  const link = sharing?.link ?? null;
  const linkOn = link?.enabled === true;

  async function copyLink() {
    setBusy(true);
    setProblem(undefined);
    const answer = await linkUrl(fileId);
    setBusy(false);
    if (!answer.ok) {
      setProblem(problemOf(answer.error));
      return;
    }
    setUrl(answer.value);
    try {
      await navigator.clipboard.writeText(answer.value);
      setCopied(true);
    } catch {
      // Not allowed to write the clipboard: the link is shown, to copy by hand.
      setCopied(false);
    }
  }

  return (
    <AccountDialog
      title={`Share "${name}"`}
      close={close}
      onSubmit={() => {
        if (!owner || email.trim() === '') return;
        void run(() => invite(fileId, email, role)).then((ok) => {
          if (ok) setEmail('');
        });
      }}
    >
      <div className="share-dialog-body">
        {owner && (
          <div className="share-invite">
            <input
              type="email"
              aria-label="Add people by email"
              placeholder="Add an email"
              autoComplete="off"
              spellCheck={false}
              value={email}
              onChange={(e) => setEmail(e.currentTarget.value)}
            />
            <RoleSelect label="Permission" value={role} onChange={setRole} />
            <button type="submit" className="share-send" disabled={busy || email.trim() === ''}>
              Send
            </button>
          </div>
        )}
        {problem !== undefined && (
          <p className="account-error" role="alert">
            {problem}
          </p>
        )}
        {sharing !== undefined && (
          <>
            <h3 id={`${fileId}-people`}>People with access</h3>
            <ul className="share-people" aria-labelledby={`${fileId}-people`}>
              <li>
                <span className="share-person">{sharing.owner}</span>
                <span className="share-tag">Owner</span>
              </li>
              {sharing.people.map((person) => (
                <li key={person.email}>
                  <span className="share-person">{person.email}</span>
                  {person.pending && <span className="share-tag">Invited</span>}
                  {owner ? (
                    <>
                      <RoleSelect
                        label={`Permission for ${person.email}`}
                        value={person.role}
                        disabled={busy}
                        onChange={(next) => void run(() => setAccess(fileId, person.email, next))}
                      />
                      <button
                        type="button"
                        className="share-remove"
                        aria-label={`Remove ${person.email}`}
                        disabled={busy}
                        onClick={() => void run(() => setAccess(fileId, person.email, null))}
                      >
                        <Icon icon="dismiss" size={16} />
                      </button>
                    </>
                  ) : (
                    <span className="share-tag">
                      {person.role === 'edit' ? 'Can edit' : 'Can view'}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
        {owner && (
          <>
            <h3>Link</h3>
            <div className="share-link">
              <label className="share-switch">
                <input
                  type="checkbox"
                  role="switch"
                  checked={linkOn}
                  disabled={busy}
                  onChange={(e) => {
                    const on = e.currentTarget.checked;
                    setUrl(undefined);
                    setCopied(false);
                    void run(() => setLink(fileId, on, linkRole));
                  }}
                />
                Anyone with the link
              </label>
              <RoleSelect
                label="Link permission"
                value={linkRole}
                disabled={busy}
                onChange={(next) => {
                  setLinkRole(next);
                  if (link !== null) void run(() => setLink(fileId, link.enabled, next));
                }}
              />
              <button
                type="button"
                className="share-copy"
                disabled={busy || !linkOn}
                onClick={() => void copyLink()}
              >
                Copy link
              </button>
            </div>
            {url !== undefined && linkOn && (
              <input
                className="share-link-url"
                aria-label="Link"
                readOnly
                value={url}
                onFocus={(e) => e.currentTarget.select()}
              />
            )}
            {copied && linkOn && <p role="status">Link copied</p>}
            {link !== null && (
              <button
                type="button"
                className="account-link"
                disabled={busy}
                onClick={() => {
                  setUrl(undefined);
                  setCopied(false);
                  void run(() => revokeLink(fileId));
                }}
              >
                Stop sharing the link
              </button>
            )}
          </>
        )}
      </div>
      <div className="account-buttons">
        <button type="button" onClick={close}>
          Close
        </button>
      </div>
    </AccountDialog>
  );
}
