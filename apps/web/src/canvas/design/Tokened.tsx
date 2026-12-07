// Binding a Design pane field to a token (CANVAS-TOKEN-014): a token button over the field's unit
// lists the tab's tokens of its kind, resolved under the frame's theme; picking one writes
// `var(--name)`. "Create Token…" names a new token from the field's value and binds it, in one
// undo step. A bound field shows the token as a chip, with Unlink writing the value back.
import type { TokenKind } from '@usual-office/core/canvas';
import { useRef, useState, type ReactNode } from 'react';

import { Dropdown, MenuEntries, useDropdown } from '../../editor/ribbon/menu.tsx';
import type { ElementInfo } from '../runtime/protocol.ts';
import { newId } from '../stage/frames.ts';
import { IconButton } from '../ui/index.ts';
import type { StylesOf, Writer } from './writer.ts';

export type Binding = {
  kind: TokenKind;
  /** The inline longhands that hold it: bound when all hold the same `var()`. */
  properties: readonly string[];
  /** A shorthand that, holding a `var()` inline, shows the field bound too. */
  shorthand?: string | undefined;
  /** The styles a value writes: `var(--name)`, or the literal Unlink puts back. */
  write: (value: string) => StylesOf;
  /** The field's value, which a new token starts from. */
  current: string | undefined;
  /** Where the value is written other than the element's inline style (a vector's shapes). */
  written?: ((info: ElementInfo) => string | undefined) | undefined;
};

const VAR = /^var\(\s*(--[\w-]+)\s*\)$/;

function boundOne(info: ElementInfo, binding: Binding): string | null {
  if (binding.written) return VAR.exec(binding.written(info)?.trim() ?? '')?.[1] ?? null;
  const short = binding.shorthand ? info.inline[binding.shorthand]?.value.trim() : undefined;
  const fromShort = short ? VAR.exec(short)?.[1] : undefined;
  if (fromShort) return fromShort;
  const names = binding.properties.map((p) => VAR.exec(info.inline[p]?.value.trim() ?? '')?.[1]);
  const [first] = names;
  return first && names.every((n) => n === first) ? first : null;
}

/** The token every picked element's field is bound to, or null. */
export function boundToken(infos: readonly ElementInfo[], binding: Binding): string | null {
  if (binding.properties.length === 0 && !binding.shorthand && !binding.written) return null;
  const names = infos.map((i) => boundOne(i, binding));
  const [first] = names;
  return first && names.every((n) => n === first) ? first : null;
}

/** A typed token name as the tab keeps it: trimmed, spaces made `-`, `--` added. */
export function tokenName(text: string): string {
  const t = text.trim().replace(/\s+/g, '-');
  return t.startsWith('--') ? t : `--${t}`;
}

function themeOf(writer: Writer): string | undefined {
  try {
    return writer.edit.session.canvas.frameTheme(writer.frame) ?? undefined;
  } catch {
    return undefined;
  }
}

function resolved(writer: Writer, name: string): string | null {
  try {
    return writer.edit.session.canvas.resolveToken(name, themeOf(writer));
  } catch {
    return null;
  }
}

function TokenMenu({
  writer,
  title,
  binding,
  bound,
}: {
  writer: Writer;
  title: string;
  binding: Binding;
  bound: string | null;
}) {
  const list = useDropdown();
  const card = useDropdown();
  const anchor = useRef<HTMLButtonElement>(null);
  const session = writer.edit.session;
  const tokens = () => {
    try {
      return session.canvas.tokens({ kinds: [binding.kind] });
    } catch {
      return [];
    }
  };
  return (
    <>
      <IconButton
        ref={anchor}
        className="cv-de-token-button"
        icon="design:token"
        label={`${title} token`}
        aria-haspopup="menu"
        aria-expanded={list.open}
        disabled={writer.disabled}
        onClick={(e) => list.toggle(e.currentTarget)}
      />
      <Dropdown state={list} label={`${title} tokens`}>
        {() => (
          <MenuEntries
            entries={[
              ...tokens().map((t) => ({
                label: t.name.slice(2),
                note: resolved(writer, t.name) ?? String(t.value),
                checked: t.name === bound,
                run: () => writer.set(binding.write(`var(${t.name})`)),
              })),
              ...(tokens().length > 0 ? [{ type: 'divider' as const }] : []),
              {
                label: 'Create Token...',
                icon: 'design:plus',
                run: () => {
                  if (anchor.current) card.show(anchor.current);
                },
              },
            ]}
          />
        )}
      </Dropdown>
      <Dropdown state={card} label="Create token" role="dialog" className="cv-de-token-card">
        {() => <CreateCard writer={writer} binding={binding} close={() => card.close()} />}
      </Dropdown>
    </>
  );
}

function CreateCard({
  writer,
  binding,
  close,
}: {
  writer: Writer;
  binding: Binding;
  close: () => void;
}) {
  const session = writer.edit.session;
  const [name, setName] = useState(() => {
    try {
      return session.canvas.nextTokenName(binding.kind).slice(2);
    } catch {
      return '';
    }
  });
  const [value, setValue] = useState(binding.current ?? '');
  const create = async () => {
    const token = tokenName(name);
    if (token === '--' || value.trim() === '') return;
    const ops = await writer.edit.styleOps(
      writer.frame,
      writer.targets(binding.write(`var(${token})`)),
    );
    const applied = writer.edit.applyLive(writer.frame, [
      { type: 'createToken', id: newId('t'), name: token, kind: binding.kind, value: value.trim() },
      ...ops,
    ]);
    if (applied) close();
  };
  const keys = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === 'Enter') {
      e.preventDefault();
      void create();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
  };
  return (
    <div className="cv-de-token-form">
      <label className="cv-ui-field">
        <span className="cv-ui-field-label">Name</span>
        <input
          aria-label="Token name"
          value={name}
          spellCheck={false}
          onChange={(e) => setName(e.currentTarget.value)}
          onKeyDown={keys}
        />
      </label>
      <label className="cv-ui-field">
        <span className="cv-ui-field-label">Value</span>
        <input
          aria-label="Token value"
          value={value}
          spellCheck={false}
          onChange={(e) => setValue(e.currentTarget.value)}
          onKeyDown={keys}
        />
      </label>
    </div>
  );
}

/** A field that can bind a token: the field with the token button, or the bound token's chip. */
export function Tokened({
  writer,
  title,
  binding,
  children,
}: {
  writer: Writer;
  title: string;
  binding: Binding;
  children: ReactNode;
}) {
  const bound = boundToken(writer.infos, binding);
  if (!bound) {
    return (
      <div className="cv-de-tokened">
        {children}
        <TokenMenu writer={writer} title={title} binding={binding} bound={null} />
      </div>
    );
  }
  const value = resolved(writer, bound);
  return (
    <div className="cv-ui-field cv-de-chip" role="group" aria-label={title}>
      {binding.kind === 'color' && value ? (
        <span className="cv-de-chip-swatch" style={{ background: value }} />
      ) : null}
      <span className="cv-de-chip-name" title={value ?? undefined}>
        {bound.slice(2)}
      </span>
      <TokenMenu writer={writer} title={title} binding={binding} bound={bound} />
      <IconButton
        icon="design:unlink"
        label="Unlink token"
        disabled={writer.disabled || value === null}
        onClick={() => value !== null && writer.set(binding.write(value))}
      />
    </div>
  );
}
