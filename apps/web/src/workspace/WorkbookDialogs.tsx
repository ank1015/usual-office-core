import { Workbook } from '@usual-office/core';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { openForImport } from '../file/importTabs.ts';
import { readImport } from '../file/transfer.ts';
import { navigate } from '../route.ts';
import { envelope } from '../sheet/changes.ts';
import { createSpreadsheet, isUpgradeBlocked, keepStorage, type SheetFile } from '../storage.ts';
import { Artwork, WorkbookMark } from './Artwork.tsx';
import { TEMPLATES } from './templates/index.ts';
import { TemplateArt } from './templates/TemplateArt.tsx';

function Modal({
  title,
  className,
  close,
  busy,
  children,
}: {
  title: string;
  className: string;
  close: () => void;
  busy: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className={`dialog ${className}`}
      aria-label={title}
      onClose={close}
      onCancel={(e) => {
        if (busy) e.preventDefault();
      }}
    >
      <div className="modal-head">
        <h2>{title}</h2>
        <button
          type="button"
          className="icon-button"
          aria-label="Close"
          disabled={busy}
          onClick={close}
        >
          <Artwork name="x" />
        </button>
      </div>
      {children}
    </dialog>
  );
}

async function createAndOpen(content: string, name?: string) {
  if (isUpgradeBlocked()) throw new Error('Close other Usual Office tabs to finish updating.');
  const file = await createSpreadsheet(content, name);
  navigate({ page: 'sheet', id: file.id });
}

function blank(kind: 'Sheet' | 'Document' | 'Page') {
  using book = Workbook.create();
  const initial = book.sheets()[0];
  if (!initial) throw new Error('The new workbook has no sheet.');
  if (kind !== 'Sheet')
    book.applyEnvelope(
      envelope([
        {
          type: 'addTab',
          kind: kind === 'Document' ? 'doc' : 'html',
          id: crypto.randomUUID(),
          name: kind + '1',
        },
        { type: 'removeSheet', sheet: initial.id },
      ]),
    );
  return book.toJson();
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function NewWorkbookDialog({ close }: { close: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function create(build: () => string, name?: string) {
    setBusy(true);
    try {
      await createAndOpen(build(), name);
      void keepStorage().catch((cause) => setError(message(cause)));
    } catch (cause) {
      setBusy(false);
      setError(message(cause));
    }
  }
  return (
    <Modal title="New workbook" className="create" busy={busy} close={close}>
      <div className="gallery">
        <h3>Start with</h3>
        <div className="starts">
          {(['Sheet', 'Document', 'Page'] as const).map((kind) => (
            <button
              className="start"
              type="button"
              disabled={busy}
              key={kind}
              onClick={() => void create(() => blank(kind))}
            >
              <Artwork
                name={
                  kind === 'Sheet'
                    ? 'start-sheet'
                    : kind === 'Document'
                      ? 'start-document'
                      : 'start-page'
                }
              />
              {kind}
            </button>
          ))}
        </div>
        <h3>Templates</h3>
        <div className="templates">
          {TEMPLATES.map((template) => (
            <button
              className="template"
              type="button"
              key={template.id}
              disabled={busy}
              onClick={() => void create(template.build, template.name)}
            >
              <span className="thumb">
                <TemplateArt id={template.id} />
              </span>
              {template.name}
            </button>
          ))}
        </div>
        {error && <p role="alert">{error}</p>}
      </div>
    </Modal>
  );
}

export function ImportDialog({
  file,
  choose,
  close,
  files,
}: {
  file: File | undefined;
  choose: (file: File | undefined) => void;
  close: () => void;
  files: SheetFile[];
}) {
  const picker = useRef<HTMLInputElement>(null);
  const [existing, setExisting] = useState(false);
  const [selected, setSelected] = useState('');
  const target = files.find((f) => f.id === selected) ?? files[0];
  const [read, setRead] = useState<{
    file: File;
    result?: Awaited<ReturnType<typeof readImport>>;
    error?: string;
  }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    if (file)
      void readImport(file).then(
        (result) => {
          if (live) {
            setError('');
            setRead({ file, result });
          }
        },
        (cause) => {
          if (live) setRead({ file, error: message(cause) });
        },
      );
    return () => {
      live = false;
    };
  }, [file]);
  const ready = read?.file === file ? read : undefined;
  async function submit() {
    if (!ready?.result || busy || isUpgradeBlocked()) return;
    setBusy(true);
    try {
      const { name, content } = ready.result;
      if (existing && target) openForImport(target.id, content);
      else await createAndOpen(content, name);
      void keepStorage().catch((cause) => setError(message(cause)));
    } catch (cause) {
      setBusy(false);
      setError(message(cause));
    }
  }
  return (
    <Modal title="Import" className="import" busy={busy} close={close}>
      <div className="import-body">
        <div className="drop">
          <Artwork name="import" />
          <button
            type="button"
            className="btn file-label"
            disabled={busy}
            onClick={() => picker.current?.click()}
          >
            Choose file
          </button>
          <input
            ref={picker}
            type="file"
            hidden
            accept=".usheet,.docx,.csv"
            onChange={(e) => {
              choose(e.currentTarget.files?.[0]);
              e.currentTarget.value = '';
            }}
          />
          <span className="formats">.usheet, .docx, .csv</span>
        </div>
        {file && (
          <div className="chosen">
            <WorkbookMark />
            {file.name}
            <span className="size">
              {file.size < 1024
                ? `${file.size} B`
                : file.size < 1024 ** 2
                  ? `${Math.round(file.size / 1024)} KB`
                  : `${(file.size / 1024 ** 2).toFixed(1)} MB`}
            </span>
          </div>
        )}
        {ready?.result?.note && <p>{ready.result.note}</p>}
        {(ready?.error || error) && <p role="alert">{ready?.error || error}</p>}
        <fieldset disabled={busy}>
          <legend>Import to</legend>
          <label className="radio-row">
            <input
              type="radio"
              name="destination"
              checked={!existing}
              onChange={() => setExisting(false)}
            />
            New workbook
          </label>
          <label className="radio-row">
            <input
              type="radio"
              name="destination"
              checked={existing}
              onChange={() => setExisting(true)}
            />
            An existing workbook
          </label>
          {existing && (
            <select
              className="picker"
              aria-label="Workbook"
              size={3}
              value={target?.id ?? ''}
              onChange={(e) => setSelected(e.currentTarget.value)}
            >
              {files.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          )}
        </fieldset>
      </div>
      <div className="footer">
        <button type="button" className="btn" disabled={busy} onClick={close}>
          Cancel
        </button>
        <button
          type="button"
          className="btn primary"
          disabled={busy || !ready?.result || (existing && !target)}
          onClick={() => void submit()}
        >
          Import
        </button>
      </div>
    </Modal>
  );
}
