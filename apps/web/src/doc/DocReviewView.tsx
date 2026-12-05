import { useFileInfo } from '../editor/fileInfo.ts';
import { useEditor } from '../editor/editor.tsx';
import { Button, ComboBox, Group, RibbonDialog, RibbonTab } from '../editor/ribbon/controls.tsx';
import { openDialog, openPane } from '../editor/ribbon/hosts.tsx';
import { docView, setDocView, setZoom, useDocView, zoomOf } from './docState.ts';
import { toggleNavigation, useFind } from './findState.ts';
import { documentCount } from './words.ts';

import { CommentGroup, TrackingGroup } from './review/ReviewRibbon.tsx';

const ZOOMS = [50, 75, 100, 150, 200];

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
        <ComboBox
          label="Zoom"
          value={`${zoom}%`}
          width={72}
          menu={() =>
            options.map((percent) => ({
              label: `${percent}%`,
              checked: percent === zoom,
              run: () => setZoom(documentId, percent),
            }))
          }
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

function WordCount({ close }: { close: () => void }) {
  const view = useDocView();
  const count = documentCount(view.index, view.selection, view.pages, view.pieces);
  const rows = [
    ['Pages', count.pages],
    ['Words', count.words],
    ['Characters (no spaces)', count.characters - count.spaces],
    ['Characters (with spaces)', count.characters],
    ['Paragraphs', count.paragraphs],
  ] as const;
  return (
    <RibbonDialog title="Word Count" className="doc-word-count" close={close} closeLabel="OK">
      <dl>
        {rows.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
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
        <Button
          label="Word Count"
          icon="doc:word-count"
          text
          onClick={() => {
            docView().finder?.selection();
            openDialog((close) => <WordCount close={close} />);
          }}
        />
      </Group>
      <CommentGroup />
      <TrackingGroup />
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
