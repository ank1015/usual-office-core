// The Token dialog (CANVAS-TOKEN-013), new or edit: the name, the kind fixed, a value control
// per kind, a switch of the default and each theme (a dot marks a theme with its own value, a
// reset makes it follow the default again), an alias picker, a description, and Enter to save.

import type { Op, Token, TokenKind } from '@usual-office/core/canvas';
import { useState } from 'react';

import { openDialog } from '../../editor/ribbon/hosts.tsx';
import { RibbonDialog } from '../../editor/ribbon/controls.tsx';
import type { CanvasSession } from '../session.ts';
import { newId } from '../stage/frames.ts';
import {
  ColorField,
  DIALOG,
  Field,
  IconButton,
  NumberField,
  Select,
  parseHex,
} from '../ui/index.ts';
import { TokenGlyph } from './glyphs.tsx';
import { DEFAULT_THEME, kindInfo, normalName, shownName, themeEntry, varOf } from './logic.ts';
import './tokens.css';

const UNITS = ['px', 'rem', 'em', '%'] as const;
const WEIGHTS = ['100', '200', '300', '400', '500', '600', '700', '800', '900'];
const FAMILIES = [
  'Inter, sans-serif',
  'system-ui, sans-serif',
  'Arial, sans-serif',
  'Helvetica, Arial, sans-serif',
  'Georgia, serif',
  '"Times New Roman", serif',
  '"Courier New", monospace',
  'ui-monospace, monospace',
];

const LENGTHS: ReadonlySet<TokenKind> = new Set([
  'radius',
  'spacing',
  'container',
  'breakpoint',
  'fontSize',
  'letterSpacing',
]);

/** A length as its number and unit, when the control can read it. */
function readLength(value: string): { n: number; unit: (typeof UNITS)[number] } | undefined {
  const match = /^(-?\d*\.?\d+)(px|rem|em|%)?$/.exec(value.trim());
  if (!match?.[1]) return undefined;
  const unit = (match[2] ?? 'px') as (typeof UNITS)[number];
  return { n: Number(match[1]), unit };
}

/** The value's control for its kind; one the control cannot read is edited as text. */
function ValueControl({
  kind,
  value,
  families,
  onChange,
  onPreview,
}: {
  kind: TokenKind;
  value: string;
  families: readonly string[];
  onChange: (value: string) => void;
  /** More Colors…' colour while it is picked, then `undefined`. */
  onPreview: (value: string | undefined) => void;
}) {
  const aliased = /^\s*var\(/.test(value) || /calc\(|color-mix\(/.test(value);
  if (!aliased && kind === 'color' && parseHex(value))
    return (
      <ColorField
        title="Value"
        color={parseHex(value)}
        onPick={(c) => c && onChange(c)}
        onPreview={onPreview}
      />
    );
  if (!aliased && kind === 'fontWeight' && WEIGHTS.includes(value.trim()))
    return (
      <Select
        title="Value"
        value={value.trim()}
        options={WEIGHTS.map((w) => ({ value: w, label: w }))}
        onChoose={onChange}
      />
    );
  if (!aliased && kind === 'fontFamily') {
    const options = [...new Set([value, ...FAMILIES, ...families])].map((f) => ({
      value: f,
      label: f,
    }));
    return <Select title="Value" value={value} options={options} onChoose={onChange} />;
  }
  const length = !aliased && LENGTHS.has(kind) ? readLength(value) : undefined;
  if (length)
    return (
      <div className="tk-length">
        <NumberField
          title="Value"
          value={length.n}
          step={length.unit === 'px' ? 1 : 0.125}
          precision={3}
          onCommit={(n) => onChange(`${n}${length.unit}`)}
          onScrub={(n) => onChange(`${n}${length.unit}`)}
        />
        <Select
          title="Unit"
          value={length.unit}
          options={UNITS.map((u) => ({ value: u, label: u }))}
          onChoose={(unit) => onChange(`${length.n}${unit}`)}
        />
      </div>
    );
  if (!aliased && (kind === 'lineHeight' || kind === 'opacity') && /^\d*\.?\d+$/.test(value.trim()))
    return (
      <NumberField
        title="Value"
        value={Number(value)}
        step={kind === 'opacity' ? 0.05 : 0.1}
        precision={2}
        {...(kind === 'opacity' ? { min: 0, max: 1 } : { min: 0 })}
        onCommit={(n) => onChange(String(n))}
        onScrub={(n) => onChange(String(n))}
      />
    );
  return <Field title="Value" value={value} onCommit={(text) => onChange(text.trim())} />;
}

type Draft = { name: string; values: Record<string, string>; description: string };

function TokenDialog({
  session,
  kind,
  token,
  close,
}: {
  session: CanvasSession;
  kind: TokenKind;
  token?: Token | undefined;
  close: () => void;
}) {
  const { canvas } = session;
  const themes = canvas.tokenThemes();
  const [draft, setDraft] = useState<Draft>(() => {
    const values: Record<string, string> = {
      [DEFAULT_THEME]: token?.value ?? kindInfo(kind).initial,
    };
    for (const theme of themes) {
      const own = token ? themeEntry(token, theme.id) : undefined;
      if (own !== undefined) values[theme.id] = own;
    }
    return {
      name: shownName(token?.name ?? canvas.nextTokenName(kind)),
      values,
      description: token?.description ?? '',
    };
  });
  const [theme, setTheme] = useState(DEFAULT_THEME);
  const [preview, setPreview] = useState<string>();
  const own = draft.values[theme];
  const value = own ?? draft.values[DEFAULT_THEME] ?? '';
  const setValue = (next: string) =>
    setDraft((d) => ({ ...d, values: { ...d.values, [theme]: next } }));
  const families = canvas.fonts().map((f) => f.family);
  const aliases = canvas
    .tokens()
    .filter((t) => t.kind === kind && t.id !== token?.id)
    .map((t) => ({ value: varOf(t.name), label: shownName(t.name) }));
  const aliasValue = aliases.some((a) => a.value === value.trim()) ? value.trim() : '';

  const save = () => {
    const name = normalName(draft.name);
    const themed: Record<string, string | null> = {};
    for (const t of themes) {
      const v = draft.values[t.id];
      if (v !== undefined) themed[t.id] = v;
      else if (token && themeEntry(token, t.id) !== undefined) themed[t.id] = null;
    }
    const op: Op = token
      ? {
          type: 'setToken',
          token: token.id,
          ...(name !== token.name && { name }),
          value: draft.values[DEFAULT_THEME] ?? '',
          themes: themed,
          description: draft.description,
        }
      : {
          type: 'createToken',
          id: newId('t'),
          name,
          kind,
          value: draft.values[DEFAULT_THEME] ?? '',
          themes: Object.fromEntries(
            Object.entries(themed).filter((e): e is [string, string] => e[1] !== null),
          ),
          ...(draft.description && { description: draft.description }),
        };
    if (session.apply(op)) close();
  };

  return (
    <RibbonDialog
      title={token ? 'Edit Token' : 'New Token'}
      className={`${DIALOG} tk-dialog`}
      close={close}
      action={token ? 'Save' : 'Create'}
      submit={save}
    >
      <div className="ribbon-dialog-fields tk-dialog-fields">
        <div className="tk-dialog-kind">
          <TokenGlyph name={kind} />
          <span>{kindInfo(kind).label}</span>
        </div>
        <label className="cv-ui-field">
          <span className="cv-ui-field-label">Name</span>
          <input
            aria-label="Name"
            value={draft.name}
            spellCheck={false}
            maxLength={128}
            onChange={(e) => {
              const name = e.currentTarget.value;
              setDraft((d) => ({ ...d, name }));
            }}
          />
        </label>
        {themes.length ? (
          <div className="tk-switch" role="radiogroup" aria-label="Theme">
            {[{ id: DEFAULT_THEME, name: 'default' }, ...themes].map((t) => (
              <button
                key={t.id}
                type="button"
                role="radio"
                aria-checked={t.id === theme}
                className="tk-switch-option"
                onClick={() => setTheme(t.id)}
              >
                {t.name}
                {t.id !== DEFAULT_THEME && draft.values[t.id] !== undefined ? (
                  <span className="tk-dot" aria-label="Own value" />
                ) : null}
              </button>
            ))}
          </div>
        ) : null}
        <div className="tk-value-row">
          <div className="tk-value" data-inherited={own === undefined || undefined}>
            <ValueControl
              key={`${theme}:${aliasValue}`}
              kind={kind}
              value={preview ?? value}
              families={families}
              onChange={setValue}
              onPreview={setPreview}
            />
          </div>
          {theme !== DEFAULT_THEME && own !== undefined ? (
            <IconButton
              icon={<TokenGlyph name="reset" />}
              label="Follow Default"
              onClick={() =>
                setDraft((d) => {
                  const values = { ...d.values };
                  delete values[theme];
                  return { ...d, values };
                })
              }
            />
          ) : null}
        </div>
        {aliases.length ? (
          <Select
            label="Alias"
            value={aliasValue}
            options={[{ value: '', label: 'None' }, ...aliases]}
            onChoose={(v) => setValue(v || (draft.values[DEFAULT_THEME] ?? kindInfo(kind).initial))}
          />
        ) : null}
        <label className="tk-description">
          <span className="tk-label">Description</span>
          <textarea
            value={draft.description}
            maxLength={1024}
            rows={2}
            onChange={(e) => {
              const description = e.currentTarget.value;
              setDraft((d) => ({ ...d, description }));
            }}
          />
        </label>
      </div>
    </RibbonDialog>
  );
}

/** Opens the Token dialog: a new token of `kind`, or `token` to edit. */
export function openTokenDialog(session: CanvasSession, kind: TokenKind, token?: Token) {
  openDialog(
    (close) => <TokenDialog session={session} kind={kind} token={token} close={close} />,
    session.editor,
  );
}
