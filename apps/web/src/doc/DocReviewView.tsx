import { useState } from 'react';
import { collapsed } from './model.ts';
import { piecesById, measureLines } from './dom.ts';
import { useFileInfo } from '../editor/fileInfo.ts';
import { useEditor } from '../editor/editor.tsx';
import { Button, ComboBox, Group, RibbonDialog, RibbonTab } from '../editor/ribbon/controls.tsx';
import { openDialog, openPane } from '../editor/ribbon/hosts.tsx';
import { Icon } from '../editor/ribbon/Icon.tsx';
import { docView, setDocView, setZoom, useDocView, zoomOf } from './docState.ts';
import { toggleNavigation, useFind } from './findState.ts';
import { openAccessibility } from './review/AccessibilityPane.tsx';
import { CommentGroup, TrackingGroup } from './review/ReviewRibbon.tsx';
import { documentCount } from './words.ts';
import { MAX_ZOOM, MIN_ZOOM } from './zoom.ts';

const ZOOMS = [50, 75, 90, 100, 120, 150, 175, 200];

export function DocViewRibbon() {
  const { documentId, focusEditor } = useEditor();
  const view = useDocView();
  const find = useFind();
  const zoom = zoomOf(view, documentId);
  const options = ZOOMS.includes(zoom) ? ZOOMS : [...ZOOMS, zoom].toSorted((a, b) => a - b);
  return (
    <RibbonTab label="Document view">
      <Group name="Document Views">
        <Button
          label="Separate Pages"
          icon="doc:one-page"
          text
          pressed={view.separatePages}
          onClick={() => setDocView({ separatePages: !view.separatePages })}
        />
        <Button
          label="Immersive Reader"
          icon="doc:reader"
          text
          onClick={() => {
            docView().finder?.selection();
            setDocView({ reader: true });
          }}
        />
      </Group>
      <Group name="Zoom">
        <span className="doc-ribbon-zoom-label" aria-hidden="true">
          <Icon icon="file:zoom" size={16} />
          Zoom
        </span>
        <ComboBox
          label="Zoom"
          value={`${zoom}%`}
          width={72}
          onCommit={(text) => {
            if (!/^\d+(?:\.\d+)?\s*%?$/.test(text)) return;
            const percent = Math.round(Number(text.replace('%', '').trim()));
            setZoom(documentId, Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, percent)));
          }}
          menu={() => [
            ...options.map((percent) => ({
              label: `${percent}%`,
              checked: percent === zoom && view.zoomFit !== 'width',
              run: () => setZoom(documentId, percent),
            })),
            { label: 'Fit', checked: view.zoomFit === 'width', run: () => view.fit?.('width') },
            { type: 'divider' },
            { label: 'One Page', run: () => view.fit?.('height') },
            { label: 'Multiple Pages', run: () => view.fit?.('multiple') },
            { label: 'Page Width', run: () => view.fit?.('width') },
          ]}
        />
        <Button label="100%" icon="doc:actual-size" text onClick={() => setZoom(documentId, 100)} />
        <Button label="One Page" icon="doc:one-page" text onClick={() => view.fit?.('height')} />
        <Button label="Page Width" icon="doc:page-width" text onClick={() => view.fit?.('width')} />
      </Group>
      <Group name="Show">
        <Button
          label="Ruler"
          icon="doc:ruler"
          text
          pressed={view.ruler}
          onClick={() => setDocView({ ruler: !view.ruler })}
        />
        <Button
          label="Navigation"
          icon="doc:navigation"
          text
          pressed={find.pane}
          onClick={() => {
            toggleNavigation();
            if (find.pane) focusEditor();
          }}
        />
      </Group>
    </RibbonTab>
  );
}

export function openWordCount() {
  docView().finder?.selection();
  openDialog((close) => <WordCount close={close} />);
}
function WordCount({ close }: { close: () => void }) {
  const view = useDocView();
  const [include, setInclude] = useState(true);
  const selected = view.selection && !collapsed(view.selection);
  const {
    counts: count,
    fragments,
    boxes,
  } = documentCount(
    selected ? view.index : view.body,
    view.selection,
    view.pages,
    view.pieces,
    include,
  );
  const root = document.querySelector<HTMLElement>('.doc-text'),
    pieces = root && piecesById(root);
  let lines = 0;
  for (const box of boxes) {
    const element =
      pieces
        ?.get(box.paragraph)
        ?.flatMap((piece) =>
          Array.from(
            piece.querySelectorAll<HTMLElement>(
              '[data-at="' + box.at + '"] .doc-box-content > span',
            ),
          ),
        ) ?? [];
    if (!element.length) {
      lines += box.text.length;
      continue;
    }
    for (const paragraph of element) {
      const range = new Range();
      range.selectNodeContents(paragraph);
      lines += Math.max(1, new Set(Array.from(range.getClientRects(), (r) => r.top)).size);
    }
  }
  for (const { paragraph, from, to } of fragments) {
    const elements = pieces?.get(paragraph.id);
    const el = elements?.[0];
    if (!el || !elements) {
      lines++;
      continue;
    }
    const measured = measureLines(
      elements,
      el.offsetWidth ? el.getBoundingClientRect().width / el.offsetWidth : 1,
    );
    lines += measured.heights.filter(
      (_, i) =>
        ((measured.start(i) ?? 0) < to && (measured.start(i + 1) ?? Infinity) > from) || !to,
    ).length;
  }
  const rows = [
    ['Pages', count.pages],
    ['Words', count.words],
    ['Characters (no spaces)', count.characters - count.spaces],
    ['Characters (with spaces)', count.characters],
    ['Paragraphs', count.paragraphs],
    ['Lines', lines],
  ] as const;
  return (
    <RibbonDialog
      title="Word Count"
      shortcutLabel="Word Count"
      className="doc-word-count"
      close={close}
      closeLabel="OK"
    >
      <dl>
        {rows.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <label>
        <input type="checkbox" checked={include} onChange={(e) => setInclude(e.target.checked)} />
        Include textboxes, footnotes and endnotes
      </label>
    </RibbonDialog>
  );
}

function Changes() {
  const file = useFileInfo();
  return (
    <>
      <ol>
        {file?.history.toReversed().map((entry, i) => (
          <li key={i}>
            <time>{new Date(entry.at).toLocaleTimeString()}</time>{' '}
            {entry.action
              .replace(
                /([a-z])([A-Z])/g,
                (__, before: string, after: string) => before + ' ' + after.toLowerCase(),
              )
              .replace(/^./, (first) => first.toUpperCase())}
          </li>
        ))}
      </ol>
    </>
  );
}
export function DocReview() {
  return (
    <RibbonTab label="Document review">
      <Group name="Proofing">
        <Button label="Word Count" icon="doc:word-count" text onClick={openWordCount} />
      </Group>
      <CommentGroup />
      <TrackingGroup />
      <Group name="Accessibility">
        <Button
          label="Check Accessibility"
          icon="review:accessibility"
          onClick={openAccessibility}
        />
      </Group>
      <Group name="Changes">
        <Button
          label="Show Changes"
          text
          icon="file:recent"
          onClick={() => openPane({ id: 'changes', title: 'Changes', render: () => <Changes /> })}
        />
      </Group>
    </RibbonTab>
  );
}
