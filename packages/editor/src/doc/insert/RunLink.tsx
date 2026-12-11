import { type CSSProperties, type ReactNode, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

import { useEditor } from '../../editor/editor.tsx';
import { useDocState } from '../docState.ts';
import { openLink, useEditorHost } from '../../host.tsx';
import { caretAt } from '../model.ts';
import { surfaceAt } from '../parts/indexes.ts';
import { openLinkEditor } from './LinkDialog.tsx';
import { externalAddress } from './linkAddress.ts';
import { changeLink, linkTarget } from './linkEdits.ts';

import { destination } from './anchors.ts';
import { Dropdown, useDropdown } from '../../editor/ribbon/menu.tsx';
import { useBuiltIn } from '../../extensions/registry.ts';
import { isEventIn, listenInShadow, portalRoot } from '../../shadow.ts';
import { textLocked } from '../review/actions.ts';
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
  const docState = useDocState();
  const host = useEditorHost();
  const href = externalAddress(address);
  const [anchor, setAnchor] = useState<HTMLAnchorElement | null>(null);
  const menu = useDropdown();
  const card = menu.ref;
  function show(element: HTMLAnchorElement) {
    if (element.closest('.doc-content')) {
      setAnchor(element);
      menu.show(element, false);
    }
  }
  useEffect(() => {
    if (!anchor) return;
    function outside(e: Event) {
      if (isEventIn(anchor, e) || isEventIn(card.current, e)) return;
      card.current?.hidePopover();
    }
    const close = () => card.current?.hidePopover();
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', outside, true);
    document.addEventListener('scroll', close, true);
    const unlisten = listenInShadow(anchor, 'scroll', close, true);
    document.addEventListener('contextmenu', close, true);
    window.addEventListener('resize', close);
    return () => {
      unlisten();
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', outside, true);
      document.removeEventListener('scroll', close, true);
      document.removeEventListener('contextmenu', close, true);
      window.removeEventListener('resize', close);
    };
  }, [anchor, card]);

  return (
    <>
      <a
        className="doc-link"
        data-at={at}
        data-mark={mark}
        role="link"
        href={href ?? destination(host, address)?.href}
        target="_blank"
        rel="noopener noreferrer"
        tabIndex={-1}
        style={style}
        onMouseEnter={(e) => show(e.currentTarget)}
        onAuxClick={(e) => e.preventDefault()}
        onClick={(e) => {
          e.preventDefault();
          if (e.ctrlKey || e.metaKey || textLocked(docState.view().mode)) {
            card.current?.hidePopover();
            const target = destination(host, address);
            if (target) docState.view().parts?.go(target.place);
            else if (href !== undefined) openLink(host, href);
          } else show(e.currentTarget);
        }}
      >
        {children}
      </a>
      {anchor &&
        createPortal(
          <Dropdown
            label="Link"
            role="dialog"
            popover="manual"
            state={menu}
            className="doc-link-card"
            onDismiss={() => setAnchor(null)}
          >
            {() => (
              <LinkActions
                anchor={anchor}
                address={address}
                close={() => card.current?.hidePopover()}
              />
            )}
          </Dropdown>,
          portalRoot(anchor),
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
  const docState = useDocState();
  const host = useEditorHost();
  const { focusEditor } = useEditor();
  const links = useBuiltIn('usual-office.links');
  const href = externalAddress(address);
  const view = docState.view();
  const internal = destination(host, address);
  const paragraph = anchor.closest<HTMLElement>('p[data-p]')?.dataset['p'];
  const run = anchor.closest<HTMLElement>('[data-at]');
  const editable = !!paragraph && !!run && !textLocked(view.mode);
  function change(remove: boolean) {
    const { finder, body, documentId } = docState.view();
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
      openLinkEditor(finder, target);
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
        {/* Editing and removing it are the built-in links' (extensions/builtIns.ts). */}
        {links ? (
          <>
            <button type="button" disabled={!editable} onClick={() => change(false)}>
              Edit
            </button>
            <button type="button" disabled={!editable} onClick={() => change(true)}>
              Remove
            </button>
          </>
        ) : null}
      </div>
    </>
  );
}
