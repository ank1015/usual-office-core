// The account, at the top bar's right, as Excel's: signed out, "Sign in", which opens the
// sign-in dialog (an email, then the code sent to it); signed in, a circle with the account's
// initials, whose menu has its email, Connected agents (the agents it let act for it, each with
// Revoke, and New token, for an agent that cannot sign in) and Sign out.

import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';

import { Icon } from '../sheet/ribbon/Icon.tsx';
import {
  type Account,
  type ConnectedAgent,
  connectedAgents,
  createAgentToken,
  finishSignIn,
  type MadeToken,
  messageOf,
  type Problem,
  type Result,
  revokeAgent,
  signOut,
  startSignIn,
  useAccount,
} from './account.ts';
import { initialsOf } from './initials.ts';
import './account.css';

/** `afterClose` gives the keyboard back where it belongs once a dialog or the menu closes. */
export function AccountButton({ afterClose }: { afterClose?: (() => void) | undefined }) {
  const account = useAccount();
  const [dialog, setDialog] = useState<'sign-in' | 'sign-out-failed' | 'agents'>();
  const [problem, setProblem] = useState<Result>();
  const close = () => {
    setDialog(undefined);
    afterClose?.();
  };
  return (
    <div className="account">
      {account === undefined ? (
        <button type="button" className="account-sign-in" onClick={() => setDialog('sign-in')}>
          Sign in
        </button>
      ) : (
        <AccountMenu
          account={account}
          afterClose={afterClose}
          showAgents={() => setDialog('agents')}
          signOut={async () => {
            const result = await signOut();
            if (!result.ok) {
              setProblem(result);
              setDialog('sign-out-failed');
            }
          }}
        />
      )}
      {dialog === 'sign-in' && <SignInDialog close={close} />}
      {dialog === 'agents' && <AgentsDialog close={close} />}
      {dialog === 'sign-out-failed' && problem !== undefined && !problem.ok && (
        <AccountDialog title="Sign out" close={close}>
          <p className="account-error" role="alert">
            {problem.problem === 'offline'
              ? "You're offline. Connect to the internet to sign out."
              : "Signing out isn't available right now. Try again later."}
          </p>
          <div className="account-buttons">
            <button type="button" className="primary" onClick={close}>
              OK
            </button>
          </div>
        </AccountDialog>
      )}
    </div>
  );
}

function AccountMenu({
  account,
  afterClose,
  showAgents,
  signOut: onSignOut,
}: {
  account: Account;
  afterClose: (() => void) | undefined;
  showAgents: () => void;
  signOut: () => Promise<void>;
}) {
  const id = useId();
  const menu = useRef<HTMLDivElement>(null);
  const initials = initialsOf(account.email);
  return (
    <>
      <button
        type="button"
        className="account-me"
        aria-label={`Account manager for ${account.email}`}
        aria-haspopup="menu"
        popoverTarget={id}
      >
        {initials}
      </button>
      <div
        id={id}
        ref={menu}
        className="account-menu"
        role="menu"
        aria-label="Account"
        popover="auto"
        onToggle={(e) => {
          if (e.newState === 'open') e.currentTarget.querySelector('button')?.focus();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Tab') e.currentTarget.hidePopover();
        }}
      >
        <div className="account-card">
          <span className="account-me account-me-large" aria-hidden="true">
            {initials}
          </span>
          <span className="account-email">{account.email}</span>
        </div>
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            menu.current?.hidePopover();
            showAgents();
          }}
        >
          Connected agents
        </button>
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            menu.current?.hidePopover();
            afterClose?.();
            void onSignOut();
          }}
        >
          Sign out
        </button>
      </div>
    </>
  );
}

/** Excel's dialog: a card over a dimmed page, its title in green, ✕ at its top right. */
export function AccountDialog({
  title,
  close,
  children,
  onSubmit,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  onSubmit?: ((event: FormEvent<HTMLFormElement>) => void) | undefined;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    // The keyboard starts in the field, as Excel's dialogs do, not on ✕.
    dialog?.querySelector('input')?.focus();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="account-dialog"
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit?.(e);
        }}
      >
        <header className="account-dialog-header">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="account-close" aria-label="Close" onClick={close}>
            <Icon icon="dismiss" />
          </button>
        </header>
        {children}
      </form>
    </dialog>
  );
}

export function SignInDialog({ close }: { close: () => void }) {
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | undefined>(() =>
    navigator.onLine ? undefined : messageOf('offline'),
  );
  const field = useRef<HTMLInputElement>(null);
  const errorId = useId();

  // Offline while the dialog is open: it says so; back online, it stops saying it.
  useEffect(() => {
    const offline = () => setProblem(messageOf('offline'));
    const online = () =>
      setProblem((shown) => (shown === messageOf('offline') ? undefined : shown));
    addEventListener('offline', offline);
    addEventListener('online', online);
    return () => {
      removeEventListener('offline', offline);
      removeEventListener('online', online);
    };
  }, []);

  async function run(action: () => Promise<Result>, then: () => void) {
    setBusy(true);
    setProblem(undefined);
    const result = await action();
    setBusy(false);
    if (result.ok) then();
    else {
      setProblem(messageOf(result.problem, result.retryAfter));
      field.current?.focus();
    }
  }

  const sendCode = () =>
    run(
      () => startSignIn(email),
      () => {
        setCode('');
        setStep('code');
      },
    );

  const invalid = problem !== undefined;
  const error = invalid ? (
    <p id={errorId} className="account-error" role="alert">
      {problem}
    </p>
  ) : null;

  if (step === 'email') {
    return (
      <AccountDialog
        key="email"
        title="Sign in"
        close={close}
        onSubmit={() => {
          if (email.trim() === '') {
            setProblem(messageOf('invalid_email'));
            field.current?.focus();
          } else void sendCode();
        }}
      >
        <label className="account-field">
          <span>Email</span>
          <input
            ref={field}
            type="email"
            autoComplete="email"
            spellCheck={false}
            value={email}
            aria-invalid={invalid || undefined}
            aria-describedby={invalid ? errorId : undefined}
            onChange={(e) => setEmail(e.currentTarget.value)}
          />
        </label>
        {error}
        <div className="account-buttons">
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={busy}>
            Next
          </button>
        </div>
      </AccountDialog>
    );
  }

  return (
    <AccountDialog
      key="code"
      title="Enter code"
      close={close}
      onSubmit={() => {
        if (code.length !== 6) {
          setProblem(messageOf('invalid_code'));
          field.current?.focus();
        } else void run(() => finishSignIn(email, code), close);
      }}
    >
      <label className="account-field">
        <span>Code sent to {email.trim()}</span>
        <input
          ref={field}
          className="account-code"
          inputMode="numeric"
          autoComplete="one-time-code"
          spellCheck={false}
          value={code}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? errorId : undefined}
          // A code pasted with spaces or a dash in it ("123 456") is still its six digits.
          onChange={(e) => setCode(e.currentTarget.value.replaceAll(/\D/g, '').slice(0, 6))}
        />
      </label>
      {error}
      <button
        type="button"
        className="account-link"
        disabled={busy}
        onClick={() => void sendCode()}
      >
        Send a new code
      </button>
      <div className="account-buttons">
        <button
          type="button"
          onClick={() => {
            setProblem(undefined);
            setStep('email');
          }}
        >
          Back
        </button>
        <button type="submit" className="primary" disabled={busy}>
          Sign in
        </button>
      </div>
    </AccountDialog>
  );
}

const DAY_FORMAT = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

/**
 * The agents the account let act for it (Claude, through MCP), each with Revoke; and New token,
 * which makes an agent token (decision 0032), shown once, for an agent that cannot sign in.
 */
function AgentsDialog({ close }: { close: () => void }) {
  const [agents, setAgents] = useState<ConnectedAgent[]>();
  const [problem, setProblem] = useState<string>();
  const [step, setStep] = useState<'list' | 'new' | MadeToken>('list');
  useEffect(() => {
    let live = true;
    void connectedAgents().then((result) => {
      if (!live) return;
      if (result.ok) setAgents(result.agents);
      else setProblem(agentsMessage(result.problem));
    });
    return () => {
      live = false;
    };
  }, []);

  async function revoke(agent: ConnectedAgent) {
    setProblem(undefined);
    const result = await revokeAgent(agent.id);
    if (result.ok) setAgents((shown) => shown?.filter((other) => other.id !== agent.id));
    else setProblem(agentsMessage(result.problem));
  }

  if (step === 'new') {
    return (
      <NewTokenDialog
        close={close}
        back={() => setStep('list')}
        made={(made) => {
          setAgents((shown) => [made.agent, ...(shown ?? [])]);
          setStep(made);
        }}
      />
    );
  }
  if (step !== 'list') {
    return <MadeTokenDialog made={step} close={close} done={() => setStep('list')} />;
  }

  return (
    <AccountDialog key="list" title="Connected agents" close={close}>
      {agents !== undefined && agents.length === 0 && <p>No agents are connected.</p>}
      {agents !== undefined && agents.length > 0 && (
        <ul className="account-agents" aria-label="Connected agents">
          {agents.map((agent) => (
            <li key={agent.id}>
              <span className="account-agent">
                <span>{agent.name}</span>
                <span className="account-agent-since">
                  {agent.kind === 'token' ? 'Token made' : 'Connected'}{' '}
                  {DAY_FORMAT.format(agent.connectedAt)}
                </span>
              </span>
              <button
                type="button"
                aria-label={`Revoke ${agent.name}`}
                onClick={() => void revoke(agent)}
              >
                Revoke
              </button>
            </li>
          ))}
        </ul>
      )}
      {problem !== undefined && (
        <p className="account-error" role="alert">
          {problem}
        </p>
      )}
      <div className="account-buttons">
        <button type="button" onClick={() => setStep('new')}>
          New token
        </button>
      </div>
    </AccountDialog>
  );
}

/** Names a new agent token; Create makes it. */
function NewTokenDialog({
  close,
  back,
  made,
}: {
  close: () => void;
  back: () => void;
  made: (made: MadeToken) => void;
}) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  return (
    <AccountDialog
      key="new"
      title="New token"
      close={close}
      onSubmit={() => {
        setBusy(true);
        setProblem(undefined);
        void createAgentToken(name).then((result) => {
          setBusy(false);
          if (result.ok) made(result);
          else setProblem(tokenMessage(result.problem));
        });
      }}
    >
      <label className="account-field">
        <span>Name</span>
        <input
          value={name}
          maxLength={100}
          placeholder="Agent"
          spellCheck={false}
          onChange={(e) => setName(e.currentTarget.value)}
        />
      </label>
      {problem !== undefined && (
        <p className="account-error" role="alert">
          {problem}
        </p>
      )}
      <div className="account-buttons">
        <button type="button" onClick={back}>
          Cancel
        </button>
        <button type="submit" className="primary" disabled={busy}>
          Create
        </button>
      </div>
    </AccountDialog>
  );
}

/** The token just made, shown this once, with the endpoint, each to copy. */
function MadeTokenDialog({
  made,
  close,
  done,
}: {
  made: MadeToken;
  close: () => void;
  done: () => void;
}) {
  return (
    <AccountDialog key="made" title={`Token for ${made.agent.name}`} close={close}>
      <p className="account-token-note">Copy the token now. It won't be shown again.</p>
      <CopyField label="Endpoint" value={made.endpoint} />
      <CopyField label="Token" value={made.token} />
      <p className="account-token-note">
        Send it as <code>Authorization: Bearer &lt;token&gt;</code>
      </p>
      <div className="account-buttons">
        <button type="button" className="primary" onClick={done}>
          Done
        </button>
      </div>
    </AccountDialog>
  );
}

function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="account-field account-copy">
      <label>
        <span>{label}</span>
        <input
          readOnly
          value={value}
          spellCheck={false}
          onFocus={(e) => e.currentTarget.select()}
        />
      </label>
      <button
        type="button"
        aria-label={`Copy ${label.toLowerCase()}`}
        onClick={() => {
          navigator.clipboard.writeText(value).then(
            () => setCopied(true),
            // Not allowed to write the clipboard: it is shown, to copy by hand.
            () => setCopied(false),
          );
        }}
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}

function tokenMessage(problem: Problem) {
  return problem === 'offline'
    ? "You're offline. Connect to the internet to make a token."
    : "Tokens aren't available right now. Try again later.";
}

function agentsMessage(problem: Problem) {
  return problem === 'offline'
    ? "You're offline. Connect to the internet to see your agents."
    : "Connected agents aren't available right now. Try again later.";
}
