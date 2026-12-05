// A page, running in its frame (decision 0021): it reads the workbook's sheets through its
// `workbook` (decision 0027, `pageWorkbook.ts`), and `window.usual` for pages written before, by
// their cells' addresses (decision 0026), over a port of its own, and is told each time the
// workbook changes (`workbook.onChange`), or the ranges it read with `usual` (`usual.onChange`).
// It changes cells only while the person viewing it has just clicked or typed in it (decision
// 0024: `pageWrites.ts`), and says what it read and changed for the Data pane (`pageData.ts`).
// In Edit mode (decision 0022) it says what is selected, and the edits made in it, which are
// applied here; the changes to its HTML are made in it in place where they can be.

import type { DataRange, Op, Page, Workbook } from '@usual-office/core';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import {
  type BridgeRequest,
  createRateLimiter,
  type HostMessage,
  readCellByAddress,
  readDataRange,
} from '../component/bridge.ts';
import { useEditor } from '../editor.tsx';
import { useOpenFile, useViewOnly } from '../history/openFile.ts';
import { useFileInfo } from '../fileInfo.ts';
import { peerColor, shortName, usePeers } from '../presence/presence.tsx';
import { useAllowedDomains } from './allowedSites.tsx';
import { commentOnElement, useCommentMarks } from './PageComments.tsx';
import { pageChanged, pageRead, pageStarted } from './pageData.ts';
import { buildPageDoc } from './pageDoc.ts';
import { isPageReport, type PageReport } from './pageReport.ts';
import { patchesBetween } from './pagePatch.ts';
import { isPageCall, PageHost, type PageSide, WORKBOOK_CHANGED } from './pageWorkbook.ts';
import { pageView, type Selected, setPageView, usePageView } from './pageView.ts';
import {
  actingIn,
  changedBy,
  isWrite,
  makeChange,
  namedRange,
  type PageRequest,
  type PageWrite,
  WRITES_PER_SECOND,
  writeOps,
} from './pageWrites.ts';

/** What the page sends in Edit mode (decision 0022). */
type FromPage =
  | { kind: 'selected'; selected: Selected | null }
  | { kind: 'text'; id: string; text: string }
  | { kind: 'delete'; id: string }
  /** A comment mark, or the selected element's Comment, clicked (decision 0024). */
  | { kind: 'comment'; id: string }
  | { kind: 'other' };

/** A digest of the ranges the page read, to tell when what it shows changed. */
function digestOf(workbook: Workbook, watched: Map<string, DataRange>): string {
  const read: Record<string, unknown> = {};
  for (const [key, data] of watched) {
    try {
      read[key] = readDataRange(workbook, data);
    } catch {
      read[key] = null;
    }
  }
  return JSON.stringify(read);
}

export function PageFrame({
  id,
  title,
  page,
  onReport,
  active = true,
}: {
  id: string;
  title: string;
  page: Page;
  active?: boolean;
  /** What the page says of itself: what failed, its height, when it settled (the render view's). */
  onReport?: ((report: PageReport) => void) | undefined;
}) {
  const editor = useEditor();
  const reportTo = useRef(onReport);
  useEffect(() => {
    reportTo.current = onReport;
  });
  const { workbook, version } = editor;
  const frame = useRef<HTMLIFrameElement>(null);
  const portRef = useRef<MessagePort | null>(null);
  const watched = useRef(new Map<string, DataRange>());
  const sent = useRef<string | undefined>(undefined);
  const viewOnly = useViewOnly();
  // What the page's `workbook` is: the file's name, and its link.
  const file = useFileInfo();
  const opened = useOpenFile();
  const fileId = opened?.serverId ?? opened?.fileId ?? file?.id ?? '';
  const name = file?.name ?? '';
  const latest = useRef({ editor, active, id, viewOnly, fileId, name });
  useLayoutEffect(() => {
    latest.current = { editor, active, id, viewOnly, fileId, name };
  });
  const limit = useRef(createRateLimiter(WRITES_PER_SECOND, 1000));
  // When the person last acted in the page, as its frame says (decision 0024).
  const acted = useRef(-Infinity);

  // The HTML the frame was started with, and what it shows now: a change to elements' attributes
  // and text is made in it in place (decision 0022); anything else starts it again, from `base`.
  const [base, setBase] = useState(page.html);
  const shownHtml = useRef(page.html);
  // The sites it may reach are in its policy: changing them starts it again (decision 0023).
  const domains = useAllowedDomains();
  // Started again for its title or its sites, it starts as the page is now: with the elements
  // changed in place since, say.
  const startedFor = JSON.stringify([title, domains]);
  const [started, setStarted] = useState(startedFor);
  if (started !== startedFor) {
    setStarted(startedFor);
    setBase(page.html);
  }
  const doc = useMemo(() => buildPageDoc(base, title, domains), [base, title, domains]);
  const { edit, choose } = usePageView();

  // The page starts once its frame has its size, as a page's scripts read it when they start
  // (a canvas sized to the window, a chart to its box).
  const [sized, setSized] = useState(false);
  useLayoutEffect(() => {
    const element = frame.current;
    if (element === null || sized) return;
    if (element.getBoundingClientRect().width > 0) {
      setSized(true);
      return;
    }
    const observer = new ResizeObserver(() => {
      if (element.getBoundingClientRect().width > 0) setSized(true);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [sized]);

  useEffect(() => {
    if (page.html === shownHtml.current) return;
    const patches =
      portRef.current === null ? undefined : patchesBetween(shownHtml.current, page.html);
    shownHtml.current = page.html;
    if (patches === undefined) setBase(page.html);
    else if (patches.length > 0) portRef.current?.postMessage({ kind: 'patch', changes: patches });
  }, [page.html]);

  useEffect(() => {
    portRef.current?.postMessage({ kind: 'edit', active, on: active && edit });
  }, [active, edit]);

  // Who else has an element of this page selected: outlined in their colour (decision 0022).
  const peers = usePeers();
  const marks = useMemo(
    () =>
      peers
        .filter((peer) => !peer.idle && peer.presence.sheet === id && peer.presence.element)
        .map((peer) => ({
          who: peer.id,
          id: peer.presence.element,
          color: peerColor(peer.author, peer.brand),
          name: shortName(peer.author),
        })),
    [peers, id],
  );
  const sentMarks = useRef(marks);
  useEffect(() => {
    sentMarks.current = marks;
    portRef.current?.postMessage({ kind: 'peers', marks });
  }, [marks]);

  // The elements with open comment threads: marked at their top right (decision 0024).
  const commentMarks = useCommentMarks(id, page.html);
  const sentComments = useRef(commentMarks);
  useEffect(() => {
    sentComments.current = commentMarks;
    portRef.current?.postMessage({ kind: 'comments', marks: commentMarks });
  }, [commentMarks]);

  useEffect(() => {
    if (active && choose !== undefined)
      portRef.current?.postMessage({ kind: 'select', id: choose.id, reveal: true });
  }, [active, choose]);

  // After each change: the page's `workbook` is told, and `usual` whether what it read changed.
  useEffect(() => {
    const port = portRef.current;
    if (port === null) return;
    port.postMessage({ kind: WORKBOOK_CHANGED });
    const digest = digestOf(workbook, watched.current);
    if (digest === sent.current) return;
    sent.current = digest;
    port.postMessage({ kind: 'change', version } satisfies HostMessage);
  }, [workbook, version]);

  // A new frame gets a new port, even if it replaces a background page before its load event.
  const attach = useCallback((element: HTMLIFrameElement | null) => {
    frame.current = element;
    if (element === null) {
      portRef.current?.close();
      portRef.current = null;
      if (latest.current.active) setPageView({ selected: undefined });
    }
  }, []);

  const loaded = useCallback(() => {
    const window = frame.current?.contentWindow;
    if (window == null) return;
    portRef.current?.close();
    watched.current.clear();
    pageStarted(latest.current.id);
    acted.current = -Infinity;
    /** A change the page asks for: one change, the person's, made only as they act. */
    const make = (change: () => { ops: Op[]; changed: DataRange[] }) => {
      const { editor: now, id: tab, viewOnly: only } = latest.current;
      const changed = makeChange(
        {
          edit: pageView().edit,
          viewOnly: only,
          acting: latest.current.active && actingIn(frame.current, acted.current),
          allowed: () => limit.current(),
          apply: (ops) => now.apply(ops),
        },
        change,
      );
      pageChanged(tab, changed);
    };
    const write = (request: PageWrite) => {
      make(() => writeOps(latest.current.editor, request));
      return true;
    };
    // The page's `workbook`: its changes are made as `usual`'s are.
    const pageHost = new PageHost((ops) => make(() => ({ ops, changed: changedBy(ops) })));
    const side = (): PageSide => {
      const { editor: now, viewOnly: only, fileId: at, name: called } = latest.current;
      return {
        workbook: now.workbook,
        meta: {
          name: called,
          link: `${location.origin}${location.pathname}#/sheet/${at}`,
          access: only ? 'view' : 'edit',
        },
      };
    };
    const channel = new MessageChannel();
    const port = channel.port1;
    portRef.current = port;
    port.addEventListener('message', (event: MessageEvent<BridgeRequest>) => {
      const message = event.data;
      if (typeof message !== 'object' || message === null) return;
      if (isPageReport(message)) {
        reportTo.current?.(message);
        return;
      }
      // Background pages still read the workbook, but cannot act on the visible editor.
      if (!latest.current.active && message.kind !== 'request') return;
      if ((message as { kind: string }).kind === 'acted') {
        acted.current = performance.now();
        return;
      }
      // Escape in the page: at full screen, back to the editor.
      if (message.kind === 'blur') setPageView({ full: false });
      const edited = message as unknown as FromPage;
      if (edited.kind === 'selected') {
        setPageView({ selected: edited.selected ?? undefined });
        return;
      }
      if (edited.kind === 'comment') {
        commentOnElement(latest.current.id, edited.id);
        return;
      }
      if (edited.kind === 'text') {
        latest.current.editor.apply({
          type: 'setElementText',
          sheet: latest.current.id,
          element: edited.id,
          text: edited.text,
        });
        return;
      }
      if (edited.kind === 'delete') {
        if (
          latest.current.editor.apply({
            type: 'removeElement',
            sheet: latest.current.id,
            element: edited.id,
          })
        ) {
          setPageView({ selected: undefined });
        }
        return;
      }
      if (message.kind !== 'request') return;
      const reply = (result: { ok: true; value: unknown } | { ok: false; error: string }) =>
        port.postMessage({ kind: 'response', id: message.id, ...result } satisfies HostMessage);
      const { editor: now, id: tab } = latest.current;
      // An address names its sheet: a page has no cells of its own.
      const host = { workbook: now.workbook, sheet: '', sheets: now.sheets };
      const request = message as PageRequest;
      try {
        const asked: unknown = message;
        if (isPageCall(asked)) {
          const { value, read } = pageHost.call(side(), asked.name, asked.args);
          reply({ ok: true, value });
          if (read !== undefined) pageRead(tab, read);
          return;
        }
        if (isWrite(request)) {
          reply({ ok: true, value: write(request) });
          return;
        }
        switch (message.method) {
          case 'getCell': {
            namedRange(host, message.address);
            const { snapshot: cell, source } = readCellByAddress(host, message.address);
            watched.current.set(JSON.stringify(source), source);
            reply({ ok: true, value: cell });
            pageRead(tab, source);
            return;
          }
          case 'getRange': {
            const source = namedRange(host, message.address);
            const cells = readDataRange(now.workbook, source);
            watched.current.set(JSON.stringify(source), source);
            reply({ ok: true, value: cells });
            pageRead(tab, source);
            return;
          }
        }
      } catch (error) {
        reply({ ok: false, error: error instanceof Error ? error.message : String(error) });
      }
    });
    port.start();
    window.postMessage({ type: 'usual:init' }, '*', [channel.port2]);
    port.postMessage({
      kind: 'edit',
      active: latest.current.active,
      on: latest.current.active && pageView().edit,
    });
    port.postMessage({ kind: 'peers', marks: sentMarks.current });
    port.postMessage({ kind: 'comments', marks: sentComments.current });
    // An element to select that the page started again for (one just inserted): it is here now.
    if (latest.current.active) {
      const chosen = pageView().choose;
      if (chosen !== undefined) port.postMessage({ kind: 'select', id: chosen.id, reveal: true });
      setPageView({ selected: undefined, choose: undefined });
    }
    const { editor: now } = latest.current;
    sent.current = digestOf(now.workbook, watched.current);
    port.postMessage({ kind: 'change', version: now.version } satisfies HostMessage);
  }, []);

  return (
    <iframe
      key={doc}
      ref={attach}
      className="page-frame"
      title={title}
      sandbox="allow-scripts"
      // Once the frame is laid out: a page started before reads its window as 0 wide.
      {...(sized ? { srcDoc: doc, onLoad: loaded } : {})}
    />
  );
}
