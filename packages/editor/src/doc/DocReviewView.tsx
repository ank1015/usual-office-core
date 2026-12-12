import { useState } from 'react';
import { collapsed } from './model.ts';
import { piecesById, measureLines } from './dom.ts';
import { useEditorCommands } from '../editor/editor.tsx';
import { Button, ComboBox, Group, RibbonDialog, RibbonTab } from '../editor/ribbon/controls.tsx';
import { openDialog } from '../editor/ribbon/hosts.tsx';
import { Icon } from '../editor/ribbon/Icon.tsx';
import { docStateOf, useDocView, useDocState } from './docState.ts';
import { currentEditor, type EditorInstance, useEditorInstance } from '../host.tsx';
import { useFind, useFinding } from './findState.ts';
import { openAccessibility } from './review/AccessibilityPane.tsx';
import { CommentGroup, TrackingGroup } from './review/ReviewRibbon.tsx';
import { documentCount } from './words.ts';
import { MAX_ZOOM, MIN_ZOOM, ZOOM_CHOICES as ZOOMS } from './zoom.ts';
import { BuiltIn } from '../extensions/BuiltIn.tsx';

export function DocViewRibbon() {
  const finding = useFinding();
  const docState = useDocState();
  const { focusEditor } = useEditorCommands();
  const separatePages = useDocView((v) => v.separatePages);
  const ruler = useDocView((v) => v.ruler);
  const zoomFit = useDocView((v) => v.zoomFit);
  const fit = useDocView((v) => v.fit);
  const find = useFind();
  const zoom = useDocView((v) => v.zoom);
  const options = ZOOMS.includes(zoom) ? ZOOMS : [...ZOOMS, zoom].toSorted((a, b) => a - b);
  return (
    <RibbonTab label="Document view">
      <Group name="Document Views">
        <Button
          label="Separate Pages"
          icon="doc:one-page"
          text
          pressed={separatePages}
          onClick={() => docState.set({ separatePages: !separatePages })}
        />
        <Button
          label="Immersive Reader"
          icon="doc:reader"
          text
          onClick={() => {
            docState.view().finder?.selection();
            docState.set({ reader: true });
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
            docState.setZoom(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, percent)));
          }}
          menu={() => [
            ...options.map((percent) => ({
              label: `${percent}%`,
              checked: percent === zoom && zoomFit !== 'width',
              run: () => docState.setZoom(percent),
            })),
            { label: 'Fit', checked: zoomFit === 'width', run: () => fit?.('width') },
            { type: 'divider' },
            { label: 'One Page', run: () => fit?.('height') },
            { label: 'Multiple Pages', run: () => fit?.('multiple') },
            { label: 'Page Width', run: () => fit?.('width') },
          ]}
        />
        <Button label="100%" icon="doc:actual-size" text onClick={() => docState.setZoom(100)} />
        <Button label="One Page" icon="doc:one-page" text onClick={() => fit?.('height')} />
        <Button label="Page Width" icon="doc:page-width" text onClick={() => fit?.('width')} />
      </Group>
      <Group name="Show">
        <Button
          label="Ruler"
          icon="doc:ruler"
          text
          pressed={ruler}
          onClick={() => docState.set({ ruler: !ruler })}
        />
        <Button
          label="Navigation"
          icon="doc:navigation"
          text
          pressed={find.pane}
          onClick={() => {
            finding.toggleNavigation();
            if (find.pane) focusEditor();
          }}
        />
      </Group>
    </RibbonTab>
  );
}

/** Word Count, in `editor`: by default the one the person works in. */
export function openWordCount(editor: EditorInstance = currentEditor()) {
  docStateOf(editor).view().finder?.selection();
  openDialog((close) => <WordCount close={close} />, editor);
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
  const root = useEditorInstance().root.current?.querySelector<HTMLElement>('.doc-text'),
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

export function DocReview() {
  const editor = useEditorInstance();
  return (
    <RibbonTab label="Document review">
      <Group name="Proofing">
        <Button label="Word Count" icon="doc:word-count" text onClick={() => openWordCount()} />
      </Group>
      <BuiltIn name={'usual-office.comments'}>
        <CommentGroup />
      </BuiltIn>
      <TrackingGroup />
      <Group name="Accessibility">
        <Button
          label="Check Accessibility"
          icon="review:accessibility"
          onClick={openAccessibility}
        />
      </Group>
      <BuiltIn name="usual-office.changes">
        <Group name="Changes">
          <Button
            label="Show Changes"
            text
            icon="file:recent"
            onClick={() =>
              void import('./changes/ChangesPane.tsx').then((m) => m.openChanges(editor))
            }
          />
        </Group>
      </BuiltIn>
    </RibbonTab>
  );
}
