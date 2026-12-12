import { rangeText } from '../ribbon/data/region.ts';
import {
  protectionHash,
  type AllowedAction,
  type EditRange,
  type Protection,
  type Range,
} from '@usual-office/core/sheets';
import { useState } from 'react';
import { type Editor, useEditor } from '../editor.tsx';
import { parseSelection } from '../gridSelection.ts';
import { Button, Group, SplitButton, RibbonField } from '../../editor/ribbon/controls.tsx';
import { ACTIONS, sheetPolicy } from './policy.ts';
import './protection.css';
import { closePane, openDialog, openPane } from '../ribbon/hosts.tsx';
import { showProtectionToast } from '../toast.tsx';
import { RibbonDialog } from '../ribbon/RibbonDialog.tsx';
import type { InScope } from '../scope.ts';

export function openProtection(scope: InScope, ranges = false) {
  openPane(scope, {
    id: 'manage-protection',
    title: 'Manage Protection',
    menu: () => [{ label: 'Close', run: () => closePane(scope) }],
    render: () => <ManageProtection ranges={ranges} />,
  });
}

function passwordPrompt(
  scope: InScope,
  title: string,
  verify: (password: string) => void,
  after: () => void,
) {
  openDialog(scope, (close) => (
    <PasswordPrompt title={title} verify={verify} after={after} close={close} />
  ));
}

function PasswordPrompt({
  title,
  verify,
  after,
  close,
}: {
  title: string;
  verify: (p: string) => void;
  after: () => void;
  close: () => void;
}) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  return (
    <RibbonDialog
      title={title}
      close={close}
      action="OK"
      submit={() => {
        try {
          verify(password);
          close();
          after();
        } catch (e) {
          setError(e instanceof Error ? e.message : String(e));
        }
      }}
    >
      <RibbonField label="Password">
        <input
          type="password"
          autoComplete="off"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </RibbonField>
      {error && <p role="alert">{error}</p>}
    </RibbonDialog>
  );
}

function pause(editor: Editor, after = () => {}, title = 'Pause Protection') {
  const verify = (p: string) => editor.accessProtection(undefined, p);
  if (sheetPolicy(editor).password) passwordPrompt(editor, title, verify, after);
  else {
    verify('');
    after();
  }
}

export function requestCellEdit(editor: Editor, range: Range, unlocked: () => void) {
  if (editor.workbook.editableRange(editor.sheet, range)) {
    if (
      !sheetPolicy(editor).enabled ||
      editor.workbook.protectionPaused(editor.sheet) ||
      sheetPolicy(editor).allowed.includes('selectUnlockedCells')
    )
      return true;
    showProtectionToast(editor);
    return false;
  }
  const entry = sheetPolicy(editor).ranges?.find(
    (r) =>
      r.password &&
      r.range.startRow <= range.startRow &&
      r.range.startCol <= range.startCol &&
      r.range.endRow >= range.endRow &&
      r.range.endCol >= range.endCol,
  );
  if (entry)
    passwordPrompt(
      editor,
      'Unlock Range',
      (p) => editor.accessProtection(entry.name, p),
      () => {
        editor.focusGrid();
        unlocked();
      },
    );
  else showProtectionToast(editor);
  return false;
}

function togglePause(editor: Editor) {
  if (editor.workbook.protectionPaused(editor.sheet)) editor.accessProtection(undefined, '', true);
  else pause(editor);
}

function updatePolicy(editor: Editor, next: Protection) {
  const current = sheetPolicy(editor);
  const paused = editor.workbook.protectionPaused(editor.sheet);
  const apply = () =>
    editor.apply({ type: 'setSheetProtection', sheet: editor.sheet, protection: next });
  if (current.enabled && current.password && !paused)
    pause(editor, apply, next.enabled ? 'Manage Protection' : 'Unprotect Sheet');
  else apply();
}

export function ProtectGroup() {
  const e = useEditor(),
    policy = sheetPolicy(e);
  const paused = e.workbook.protectionPaused(e.sheet);
  const structure = e.workbook.structureProtected();
  return (
    <Group name="Protect">
      <SplitButton
        label="Manage Protection"
        text
        icon="protection:lock"
        arrowLabel="Protect options"
        onClick={() => openProtection(e)}
        menu={() => [
          {
            label: policy.enabled ? 'Unprotect Sheet' : 'Protect Sheet',
            run: () => {
              openProtection(e);
              updatePolicy(e, { ...policy, enabled: !policy.enabled });
            },
          },
          {
            label: 'Protect Workbook',
            checked: structure,
            run: () => {
              const toggle = () => e.apply({ type: 'protectWorkbook', enabled: !structure });
              if (e.workbook.structurePasswordRequired())
                passwordPrompt(
                  e,
                  'Unprotect Workbook',
                  (p) => e.workbook.authorizeStructure(p),
                  toggle,
                );
              else toggle();
            },
          },
          { label: 'Allow Edit Ranges', run: () => openProtection(e, true) },
        ]}
      />
      <Button
        text
        label={paused ? 'Resume Protection' : 'Pause Protection'}
        icon="protection:lock"
        disabled={!policy.enabled}
        onClick={() => togglePause(e)}
      />
    </Group>
  );
}

function ManageProtection({ ranges }: { ranges: boolean }) {
  const e = useEditor();
  return <PolicyForm key={e.sheet} editor={e} showRanges={ranges} />;
}

function PolicyForm({ editor: e, showRanges }: { editor: Editor; showRanges: boolean }) {
  const policy = sheetPolicy(e);
  const [password, setPassword] = useState(''),
    [confirm, setConfirm] = useState('');

  const [error, setError] = useState('');
  const entries = policy.ranges ?? [];
  const save = (next: Protection) => updatePolicy(e, next);
  return (
    <div className="sheet-protection-pane">
      <strong>Protect sheet</strong>
      <label className="protect-toggle">
        <input
          role="switch"
          aria-label="Protect sheet"
          type="checkbox"
          checked={policy.enabled}
          onChange={(ev) => save({ ...policy, enabled: ev.target.checked })}
        />
        {policy.enabled ? 'On' : 'Off'}
      </label>
      <p>
        Protect this sheet to prevent unwanted changes. You can unlock specific ranges for editing
        while it's on.
      </p>
      <details open key={showRanges ? 'ranges' : 'manage'}>
        <summary>Unlocked ranges</summary>
        <p>Add ranges that can be edited while protection is on.</p>
        <ul>
          {entries.map((entry) => (
            <li key={entry.name}>
              <span>
                {entry.name} · {rangeText(entry.range)}
              </span>
              <button
                aria-label={'Edit ' + entry.name}
                onClick={() =>
                  openDialog(e, (close) => (
                    <RangeDialog
                      editor={e}
                      entry={entry}
                      close={close}
                      save={(updated) =>
                        save({ ...policy, ranges: entries.map((r) => (r === entry ? updated : r)) })
                      }
                    />
                  ))
                }
              >
                Edit
              </button>
              <button
                aria-label={'Remove ' + entry.name}
                onClick={() => save({ ...policy, ranges: entries.filter((r) => r !== entry) })}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
        <button
          onClick={() =>
            openDialog(e, (close) => (
              <RangeDialog
                editor={e}
                close={close}
                save={(entry) => save({ ...policy, ranges: [...entries, entry] })}
              />
            ))
          }
        >
          Add range
        </button>
      </details>
      <details>
        <summary>Sheet protection password</summary>
        <fieldset disabled={!policy.enabled}>
          <label>
            Password (optional)
            <input
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(ev) => setPassword(ev.target.value)}
            />
          </label>
          <label>
            Confirm password
            <input
              type="password"
              autoComplete="new-password"
              value={confirm}
              onChange={(ev) => setConfirm(ev.target.value)}
            />
          </label>
          {error && <p role="alert">{error}</p>}
          <button
            disabled={!password && !confirm && !policy.password}
            onClick={() => {
              if (password !== confirm) {
                setError('The passwords do not match.');
                return;
              }
              const { password: _oldPassword, ...rest } = policy;
              save(password ? { ...rest, password: protectionHash(password) } : rest);
              setPassword('');
              setConfirm('');
              setError('');
            }}
          >
            Save
          </button>
          <button
            disabled={!password && !confirm}
            onClick={() => {
              setPassword('');
              setConfirm('');
              setError('');
            }}
          >
            Cancel
          </button>
        </fieldset>
      </details>
      <details>
        <summary>Options</summary>
        <fieldset>
          <legend>Allow users of this sheet to:</legend>
          {(Object.entries(ACTIONS) as [AllowedAction, string][]).map(([action, label]) => (
            <label key={action}>
              <input
                type="checkbox"
                checked={policy.allowed.includes(action)}
                onChange={(ev) =>
                  save({
                    ...policy,
                    allowed: ev.target.checked
                      ? [...policy.allowed, action]
                      : policy.allowed.filter((a) => a !== action),
                  })
                }
              />
              {label}
            </label>
          ))}
        </fieldset>
      </details>
      <p>Sheet protection helps prevent accidental edits.</p>
      <a
        href="https://support.microsoft.com/office/3179efdb-1285-4d49-a9c3-f4ca36276de6"
        target="_blank"
        rel="noreferrer"
      >
        Learn more
      </a>
    </div>
  );
}

function RangeDialog({
  editor,
  entry,
  close,
  save,
}: {
  editor: Editor;
  entry?: EditRange;
  close: () => void;
  save: (entry: EditRange) => void;
}) {
  const entries = sheetPolicy(editor).ranges ?? [];
  const [name, setName] = useState(() => {
    let n = 1;
    while (entries.some((r) => r.name.toLowerCase() === 'range' + n)) n++;
    return entry?.name ?? 'Range' + n;
  });
  const [ref, setRef] = useState(rangeText(entry?.range ?? editor.selection.last));
  const [password, setPassword] = useState(''),
    [confirm, setConfirm] = useState('');
  const [changePassword, setChangePassword] = useState(!entry?.password);
  const [error, setError] = useState('');
  return (
    <RibbonDialog
      title={entry ? 'Edit range' : 'Add range'}
      close={close}
      action="Save"
      submit={() => {
        const range = parseSelection(ref.replaceAll('$', ''), 1048576, 16384);
        const title = name.trim();
        if (
          !range ||
          !title ||
          entries.some((r) => r !== entry && r.name.toLowerCase() === title.toLowerCase())
        ) {
          setError('Enter a unique range name and a valid cell range.');
          return;
        }
        if (changePassword && password !== confirm) {
          setError('The passwords do not match.');
          return;
        }
        const hash = changePassword
          ? password
            ? protectionHash(password)
            : undefined
          : entry?.password;
        close();
        save({ name: title, range, ...(hash && { password: hash }) });
      }}
    >
      <RibbonField label="Range name">
        <input value={name} onChange={(ev) => setName(ev.target.value)} />
      </RibbonField>
      <RibbonField label="Range">
        <input value={ref} onChange={(ev) => setRef(ev.target.value)} />
      </RibbonField>
      {entry?.password && (
        <label>
          <input
            type="checkbox"
            checked={changePassword}
            onChange={(ev) => setChangePassword(ev.target.checked)}
          />
          Change range password
        </label>
      )}
      {changePassword && (
        <>
          <RibbonField label="Range password (optional)">
            <input
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(ev) => setPassword(ev.target.value)}
            />
          </RibbonField>
          <RibbonField label="Confirm password">
            <input
              type="password"
              autoComplete="new-password"
              value={confirm}
              onChange={(ev) => setConfirm(ev.target.value)}
            />
          </RibbonField>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </RibbonDialog>
  );
}
