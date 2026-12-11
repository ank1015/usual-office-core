import {
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { type LinkTarget, type LinkedBlock } from '@usual-office/core/docs';
import { type LinkState } from '@usual-office/core/links';
import { matchShortcut } from '../editor/shortcuts.ts';
import { EditorContext } from '../editor/editor.tsx';
import { ObjectMenu, useObjectMenu } from '../editor/ribbon/insert/ObjectMenu.tsx';
import { useDocState } from '../doc/docState.ts';
import { useNavigate } from '../host.tsx';
import { FieldPage } from '../doc/parts/Fields.tsx';
import { resolver } from './resolver.ts';
import {
  currentEntry,
  display,
  errorMessage,
  needsUpdate,
  automaticUpdate,
  openSource,
  updateLinks,
} from './commands.ts';
import { openEditLinks } from './dialogs.tsx';
import { condition } from '../doc/table/borders.ts';
import { hasHeader } from './tableValue.ts';
import './links.css';

export function LinkedContent({
  state,
  target,
  style,
  print = false,
  blockPage,
}: {
  state: LinkState;
  target: LinkTarget;
  style?: CSSProperties;
  print?: boolean;
  blockPage?: number | undefined;
}) {
  const docState = useDocState();
  const navigate = useNavigate();
  const piecePage = useContext(FieldPage);
  const page = blockPage ?? piecePage;
  const element = useRef<HTMLDivElement & HTMLSpanElement>(null);
  // None in a viewer (`DocumentView`): the content is shown as it was kept, and not updated.
  const editor = useContext(EditorContext),
    menu = useObjectMenu();
  const latest = useRef({ editor, state, target });
  useLayoutEffect(() => {
    latest.current = { editor, state, target };
  });
  const [selected, select] = useState(false);
  const refKey = JSON.stringify({ link: state.link, target });
  useEffect(() => {
    const el = element.current;
    if (!el || print || !latest.current.editor || el.closest('.doc-print-page')) return;
    let stop: (() => void) | undefined;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) {
        stop?.();
        stop = undefined;
        return;
      }
      if (stop) return;
      const watched = JSON.parse(refKey) as { link: LinkState['link']; target: LinkTarget };
      stop = resolver.watch(
        watched.link,
        (result) => {
          const live = currentEntry(docState, watched.target);
          if (
            !live ||
            JSON.stringify(live.state.link.at) !== JSON.stringify(watched.link.at) ||
            live.state.link.file !== watched.link.file ||
            live.state.link.part !== watched.link.part ||
            !needsUpdate(live, result)
          )
            return;
          const shown = latest.current.editor;
          if (shown) automaticUpdate(docState, shown, live, result);
        },
        latest.current.editor?.documentId,
      );
    });
    const sheet = el.closest('.doc-pages')?.querySelectorAll(':scope > .doc-page')[page];
    observer.observe(sheet ?? el);
    return () => {
      observer.disconnect();
      stop?.();
    };
  }, [refKey, print, page, docState]);
  const inline = 'object' in target,
    Tag = inline ? 'span' : 'div';
  const value = state.cached,
    // Names made up for a table without a header row are not drawn (LINK-DOC-002).
    header = value?.type === 'table' && hasHeader(value),
    warning = state.error && (
      <span className="link-warning" aria-label={errorMessage(state)}>
        ⚠
      </span>
    );
  const editable = docState.view().mode !== 'Viewing';
  const text = display(value, state.link.shown);
  const model = editor?.model;
  const tableStyles = useMemo(() => model?.docTableStyles() ?? [], [model]);
  const tableStyle = tableStyles.find(
    (s) => s.name === ((state as LinkedBlock).style ?? 'Table Grid'),
  );
  function cellStyle(row: number, col: number): CSSProperties {
    if (value?.type !== 'table') return {};
    const flags = (state as LinkedBlock).look;
    const format = condition(
      {
        columns: value.columns,
        rows: { length: value.rows.length + (header ? 1 : 0) },
        ...(flags !== undefined && { look: flags }),
      },
      row,
      col,
      tableStyle,
    );
    return {
      backgroundColor: format.fill ?? 'transparent',
      color: format.color,
      fontWeight: format.bold ? 'bold' : 'normal',
      border: tableStyle?.borderColor ? '1px solid ' + tableStyle.borderColor : 'none',
    };
  }
  return (
    <>
      <Tag
        ref={element}
        contentEditable={false}
        tabIndex={print ? undefined : 0}
        data-linked-block={inline ? undefined : target.block}
        data-data-link=""
        data-error={state.error}
        data-selected={selected || undefined}
        data-at={inline ? target.object.at : undefined}
        data-doc-object={inline ? 'link' : undefined}
        title={errorMessage(state)}
        style={style}
        className={inline ? 'linked-inline' : 'linked-block'}
        onFocus={() => select(true)}
        onBlur={() => select(false)}
        onClick={() => {
          if (inline)
            docState
              .view()
              .finder?.select(
                { anchor: target.object, focus: { ...target.object, at: target.object.at + 1 } },
                false,
              );
          if (!inline && state.cached?.type === 'table')
            docState.set({ selectedLinkedTable: target.block });
          select(true);
        }}
        onKeyDownCapture={(e) => {
          if (matchShortcut(e.nativeEvent, 'document')?.command === 'updateField') {
            e.preventDefault();
            e.stopPropagation();
            if (editor) void updateLinks(docState, editor, [{ target, state }]);
          }
        }}
        onContextMenu={(e) => {
          if (print) return;
          e.preventDefault();
          e.stopPropagation();
          select(true);
          menu.open(e.clientX, e.clientY);
        }}
      >
        {!inline && value?.type === 'table' ? (
          <table aria-label="Linked table" style={{ borderColor: tableStyle?.borderColor }}>
            {header && (
              <thead>
                <tr>
                  {value.columns.map((c, i) => (
                    <th key={i} style={cellStyle(0, i)}>
                      {c.name}
                    </th>
                  ))}
                </tr>
              </thead>
            )}
            <tbody>
              {value.rows.map((r, i) => (
                <tr key={i}>
                  {r.map((c, j) => (
                    <td key={j} style={cellStyle(i + (header ? 1 : 0), j)}>
                      {c.text}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        ) : !inline && value?.type === 'text' ? (
          value.paragraphs.map((p, i) => {
            const s = docState.view().styles.find((definition) => definition.name === p.style);
            return (
              <p
                key={i}
                style={
                  s
                    ? {
                        fontFamily: s.font,
                        fontSize: s.size + 'pt',
                        color: s.color,
                        fontWeight: s.bold ? 'bold' : undefined,
                      }
                    : undefined
                }
              >
                {p.text}
              </p>
            );
          })
        ) : value?.type === 'table' || state.error === 'wrongKind' ? (
          state.link.shown
        ) : (
          text
        )}
        {warning}
      </Tag>
      {!print && (
        <ObjectMenu
          menu={menu}
          label="Link actions"
          entries={() => [
            {
              label: 'Update Link',
              icon: 'parts:update',
              shortcut: 'F9',
              disabled: !editable,
              run: () => {
                if (editor) void updateLinks(docState, editor, [{ target, state }]);
              },
            },
            {
              label: 'Open Source',
              disabled: state.link.file !== docState.view().workbook || !state.link.part,
              icon: 'layout:open',
              run: () => openSource(state.link, docState, navigate),
            },
            {
              label: 'Edit Links to Files…',
              icon: 'file:link',
              run: () => openEditLinks(target),
            },
            { label: 'Copy', icon: 'copy', run: () => void navigator.clipboard.writeText(text) },
            {
              label: 'Break Link',
              icon: 'doc:remove-link',
              disabled: !editable,
              run: () => editor?.apply({ type: 'breakLink', ...target }),
            },
          ]}
        />
      )}
    </>
  );
}
