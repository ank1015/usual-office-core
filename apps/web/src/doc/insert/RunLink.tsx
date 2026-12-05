import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { useEditor } from '../../editor/editor.tsx';
import { docView } from '../docState.ts';
import { caretAt } from '../model.ts';
import { surfaceAt } from '../parts/indexes.ts';
import { openDocLink } from './LinkDialog.tsx';
import { externalAddress } from './linkAddress.ts';
import { changeLink, linkTarget } from './linkEdits.ts';

import { resolveAnchor } from './anchors.ts';
import { hrefOf } from '../../route.ts';

function destination(address: string) {
  const { body, documentId } = docView();
  if (!body || !documentId || !address.startsWith('#')) return;
  const at = address.slice(1);
  const anchor = resolveAnchor(body, at);
  if (anchor)
    return {
      place: anchor.range.from,
      href: new URL(hrefOf({ page: 'doc', id: documentId, at }), location.href).href,
    };
}

export function RunLink({
  address,
  mark,
  at,
  style,
  children,
}: {
  address: string;
  mark?: string | undefined;
  at?: number;
  style: CSSProperties;
  children: ReactNode;
}) {
  const href = externalAddress(address);
  const [anchor, setAnchor] = useState<HTMLAnchorElement | null>(null);
  const card = useRef<HTMLDivElement>(null);
  function show(element: HTMLAnchorElement) {
    if (element.closest('.doc-content')) setAnchor(element);
  }
  useEffect(() => {
    if (!anchor) return;
    function outside(e: Event) {
      if (
        e.target instanceof Node &&
        (anchor?.contains(e.target) || card.current?.contains(e.target))
      )
        return;
      setAnchor(null);
    }
    const close = () => setAnchor(null);
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', outside, true);
    document.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', outside, true);
      document.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [anchor]);
  const rect = anchor?.getBoundingClientRect();
  return (
    <>
      <a
        className="doc-link"
        data-at={at}
        data-mark={mark}
        role="link"
        href={href ?? destination(address)?.href}
        target="_blank"
        rel="noopener noreferrer"
        tabIndex={-1}
        style={style}
        onMouseEnter={(e) => show(e.currentTarget)}
        onMouseLeave={(e) => {
          if (!(e.relatedTarget instanceof Node && card.current?.contains(e.relatedTarget)))
            setAnchor(null);
        }}
        onAuxClick={(e) => e.preventDefault()}
        onClick={(e) => {
          e.preventDefault();
          if (e.ctrlKey || e.metaKey || docView().mode === 'Viewing') {
            setAnchor(null);
            const target = destination(address);
            if (target) docView().parts?.go(target.place);
            else if (href !== undefined) window.open(href, '_blank', 'noopener,noreferrer');
          } else show(e.currentTarget);
        }}
      >
        {children}
      </a>
      {anchor &&
        rect &&
        createPortal(
          <div
            ref={card}
            className="doc-link-card"
            role="dialog"
            aria-label="Link"
            style={{
              left: Math.max(4, Math.min(rect.left, window.innerWidth - 284)),
              top: rect.bottom,
              ...(rect.bottom > window.innerHeight - 90 && {
                top: rect.top,
                transform: 'translateY(-100%)',
              }),
            }}
            onMouseLeave={(e) => {
              if (!(e.relatedTarget instanceof Node && anchor.contains(e.relatedTarget)))
                setAnchor(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setAnchor(null);
                anchor.closest<HTMLElement>('[contenteditable=true]')?.focus();
              }
            }}
          >
            <LinkActions anchor={anchor} address={address} close={() => setAnchor(null)} />
          </div>,
          document.body,
        )}
    </>
  );
}

function LinkActions({
  anchor,
  address,
  close,
}: {
  anchor: HTMLAnchorElement;
  address: string;
  close: () => void;
}) {
  const { focusEditor } = useEditor();
  const href = externalAddress(address);
  const view = docView();
  const internal = destination(address);
  const paragraph = anchor.closest<HTMLElement>('p[data-p]')?.dataset['p'];
  const run = anchor.closest<HTMLElement>('[data-at]');
  const editable = !!paragraph && !!run && view.mode !== 'Viewing';
  function change(remove: boolean) {
    const { finder, body, documentId } = docView();
    if (!finder || !body || !documentId || !paragraph || !run) return;
    const index = surfaceAt(body, paragraph)?.index ?? body;
    if (!index.has(paragraph)) return;
    const target = linkTarget(index, caretAt({ paragraph, at: Number(run.dataset['at']) }));
    if (target.address !== address) return;
    close();
    if (remove) {
      const edit = changeLink(index, target, target.text, null);
      if (edit && finder.perform(edit)) focusEditor();
    } else {
      finder.select(target.selection);
      openDocLink();
    }
  }
  return (
    <>
      <span className="doc-link-address">{address}</span>
      <div>
        <a
          href={href ?? internal?.href}
          onClick={(e) => {
            if (internal) {
              e.preventDefault();
              close();
              view.parts?.go(internal.place);
            }
          }}
          role="link"
          aria-disabled={(!href && !internal) || undefined}
          target="_blank"
          rel="noopener noreferrer"
        >
          Open
        </a>
        <button
          type="button"
          disabled={!href && !internal}
          onClick={() => {
            const url = internal?.href ?? href;
            if (url) void navigator.clipboard.writeText(url);
          }}
        >
          Copy link
        </button>
        <button type="button" disabled={!editable} onClick={() => change(false)}>
          Edit
        </button>
        <button type="button" disabled={!editable} onClick={() => change(true)}>
          Remove
        </button>
      </div>
    </>
  );
}
