import {
  createContext,
  type CSSProperties,
  useContext,
  useState,
  useSyncExternalStore,
} from 'react';

import type { MenuEntry } from '../editor/ribbon/menu.tsx';

import {
  Button,
  ComboBox,
  Group,
  Joined,
  MenuButton,
  openDialog,
  RibbonDialog,
  RibbonTab,
  SplitButton,
} from '../editor/ribbon/controls.tsx';
import { fontListEntries, rememberFont } from '../editor/ribbon/home/fonts.tsx';
import { shortcutForLabel } from '../editor/shortcuts.ts';
import { useKeymap } from '../keymap/keymap.ts';
import { fontKey, googleFontsRevision, subscribeGoogleFonts } from '../fonts/googleFonts.ts';
import { CASE_OPTIONS } from './changeCase.ts';
import { focusedParagraph, useDocView, useDocState } from './docState.ts';
import { DOC_SIZES, fontBoxText, parseDocSize } from './fontSize.ts';
import {
  bulletEntries,
  clipboardEntries,
  fontColorEntries,
  highlightEntries,
  IconTiles,
  lineSpacingEntries,
  numberingEntries,
  styleEntries,
  wordColorEntries,
} from './menus.tsx';
import {
  PARAGRAPH_BORDERS,
  type ParagraphBorder,
  paragraphBorder,
  paragraphBordersMenu,
} from './ParagraphBordersMenu.tsx';
import { openParagraph } from './ParagraphDialogs.tsx';
import { formatParagraphs } from './paragraphCommands.ts';
import type { Align, DocRibbonProps } from './ribbonState.ts';
import { useBuiltIn } from '../extensions/registry.ts';

export const DocRibbonContext = createContext<DocRibbonProps | null>(null);

function useDocRibbon(): DocRibbonProps {
  const props = useContext(DocRibbonContext);
  if (props === null) throw new Error('DocHome is drawn by DocRibbon.');
  return props;
}

const ALIGNMENTS: { label: string; icon: string; value: Align }[] = [
  { label: 'Align Left', icon: 'align-left', value: 'left' },
  { label: 'Center', icon: 'align-center', value: 'center' },
  { label: 'Align Right', icon: 'align-right', value: 'right' },
  { label: 'Justify', icon: 'doc:align-justify', value: 'justify' },
];

/** Word's Special Indent: a first line or hanging indent of half an inch (36 points), or none. */
function specialIndent(kind: 'none' | 'first' | 'hanging') {
  formatParagraphs((p) =>
    kind === 'hanging'
      ? { indentFirst: -36, indentLeft: Math.max(p.indentLeft ?? 0, 36) }
      : { indentFirst: kind === 'first' ? 36 : 0 },
  );
}

/**
 * How narrow the window is (DOCS-TAB-007): as Word's, each step moves more of a group into its
 * own "…" before the row's ⋯ takes whole groups. 1: Line Spacing and Paragraph Options; 2:
 * the indents, Text Alignment and Strikethrough too.
 */
const homeBreakpoints = ['(max-width: 1279px)', '(max-width: 1100px)'];
function homeDensity() {
  return homeBreakpoints.filter((query) => window.matchMedia(query).matches).length;
}
function watchHomeWidth(notify: () => void) {
  const media = homeBreakpoints.map((query) => window.matchMedia(query));
  for (const query of media) query.addEventListener('change', notify);
  return () => {
    for (const query of media) query.removeEventListener('change', notify);
  };
}

// Home as Word for the web's single-line ribbon has it: Undo; the Clipboard menu and Format
// Painter; the font's boxes and buttons, then "More Formatting Options"; the paragraph's lists,
// indents, Text Alignment, Border Options, Paragraph Shading, Line Spacing and Paragraph
// Options, then "More Paragraph Options"; the Styles box; and Find. Word's Checklist, Editor,
// Dictate, Add-ins and Copilot are its online services, and left out.
export function DocHome() {
  // The keys as the host's keymap has them now.
  const keymap = useKeymap();
  const shortcutFor = (label: string) => shortcutForLabel(label, keymap);
  const docState = useDocState();
  const searching = useBuiltIn('usual-office.find');
  const { state, actions } = useDocRibbon();
  const selectEntries: MenuEntry[] = [
    {
      label: 'Select All',
      icon: 'doc:select',
      shortcut: shortcutFor('Select All'),
      run: actions.selectAll,
    },
  ];
  useSyncExternalStore(subscribeGoogleFonts, googleFontsRevision);
  // What the main parts of Highlight, Font Color, Border Options and Paragraph Shading apply:
  // the last chosen, as Word's.
  const [highlight, setHighlight] = useState('#ffff00');
  const [fontColor, setFontColor] = useState('#ff0000');
  const [border, setBorder] = useState<ParagraphBorder>('Outside Borders');
  const [shadingColor, setShadingColor] = useState<string | null>(null);
  const list = state.list;
  const bidi = useDocView((v) => focusedParagraph(v)?.bidi);
  const shading = useDocView((v) => focusedParagraph(v)?.shading);
  const firstIndent = useDocView((v) => focusedParagraph(v)?.indentFirst ?? 0);
  const showMarks = useDocView((v) => v.showMarks);
  const applyFont = (font: string) => {
    rememberFont(font);
    actions.setFont(font);
  };
  const fonts = (query?: string) =>
    fontListEntries((font) => fontKey(font) === fontKey(state.font ?? ''), applyFont, query);
  const pickBorder = (option: ParagraphBorder) => {
    if (option !== 'No Border' && option !== 'Inside Vertical Border') setBorder(option);
    paragraphBorder(option);
  };
  const pickShading = (color: string | null) => {
    setShadingColor(color);
    formatParagraphs({ shading: color });
  };
  const density = useSyncExternalStore(watchHomeWidth, homeDensity);
  const align = ALIGNMENTS.find((a) => a.value === state.align);
  const look = state.styles.find((s) => s.name === state.style);

  const alignmentEntries = (): MenuEntry[] =>
    ALIGNMENTS.map(({ label, icon, value }) => ({
      label,
      icon,
      shortcut: shortcutFor(label),
      checked: state.align === value,
      run: () => actions.setAlign(value),
    }));
  // What the narrower steps move into the groups' "…" menus, above their own items.
  const movedFont: MenuEntry[] =
    density < 2
      ? []
      : [
          {
            label: 'Strikethrough',
            icon: 'strikethrough',
            checked: state.strike === true,
            checkRole: 'menuitemcheckbox',
            run: () => actions.toggleMark('strike'),
          },
        ];
  const movedParagraph: MenuEntry[] = [
    ...(density < 2
      ? []
      : [
          {
            label: 'Decrease Indent',
            icon: 'indent-decrease',
            shortcut: shortcutFor('Decrease Indent'),
            run: () => actions.indent(-1),
          },
          {
            label: 'Increase Indent',
            icon: 'indent-increase',
            shortcut: shortcutFor('Increase Indent'),
            run: () => actions.indent(1),
          },
          {
            label: 'Text Alignment',
            icon: align?.icon ?? 'align-left',
            submenu: alignmentEntries,
          },
        ]),
    ...(density < 1
      ? []
      : [
          {
            label: 'Line Spacing',
            icon: 'doc:line-spacing',
            submenu: () => lineSpacingEntries(state, actions),
          },
          { label: 'Paragraph Options', icon: 'doc:paragraph-options', run: openParagraph },
          { type: 'divider' } as const,
        ]),
  ];
  return (
    <RibbonTab label="Document formatting">
      <Group name="Undo">
        <SplitButton
          label="Undo"
          icon="undo"
          disabled={!state.canUndo}
          arrowDisabled={!state.canUndo && !state.canRedo}
          onClick={actions.undo}
          menu={() => [
            { label: 'Undo', icon: 'undo', disabled: !state.canUndo, run: actions.undo },
            { label: 'Redo', icon: 'redo', disabled: !state.canRedo, run: actions.redo },
          ]}
        />
      </Group>
      <Group name="Clipboard">
        <MenuButton
          label="Clipboard"
          icon="paste"
          keywords={['Paste', 'Cut', 'Copy']}
          menu={() => clipboardEntries(state, actions)}
        />
        <Button
          label="Format Painter"
          icon="format-painter"
          pressed={state.painting === true}
          onClick={() => actions.formatPainter()}
          onDoubleClick={() => actions.formatPainter(true)}
        />
      </Group>
      <Group name="Font">
        <Joined>
          <ComboBox
            label="Font"
            value={fontBoxText(state.font)}
            width={120}
            menuClassName="x-font-menu"
            menu={fonts}
            filterMenu={fonts}
            onCommit={applyFont}
          />
          <ComboBox
            label="Font Size"
            value={state.size === undefined ? '' : String(state.size)}
            width={56}
            menu={() =>
              DOC_SIZES.map((size) => ({
                label: String(size),
                checked: size === state.size,
                run: () => actions.setSize(size),
              }))
            }
            onCommit={(text) => {
              const typed = parseDocSize(text);
              if (typed !== undefined) actions.setSize(typed);
              else
                openDialog((close) => (
                  <RibbonDialog title="Font Size" close={close} closeLabel="OK">
                    <p>This is not a valid number.</p>
                  </RibbonDialog>
                ));
            }}
          />
        </Joined>
        <Button
          label="Grow Font Size"
          icon="grow-font"
          shortcut={shortcutFor('Increase Font Size')}
          onClick={() => actions.stepSize(1)}
        />
        <Button
          label="Shrink Font Size"
          icon="shrink-font"
          shortcut={shortcutFor('Decrease Font Size')}
          onClick={() => actions.stepSize(-1)}
        />
        <Button
          label="Bold"
          icon="bold"
          pressed={state.bold === true}
          onClick={() => actions.toggleMark('bold')}
        />
        <Button
          label="Italic"
          icon="italic"
          pressed={state.italic === true}
          onClick={() => actions.toggleMark('italic')}
        />
        <Button
          label="Underline"
          icon="underline"
          pressed={state.underline === true}
          onClick={() => actions.toggleMark('underline')}
        />
        {density < 2 && (
          <Button
            label="Strikethrough"
            icon="strikethrough"
            pressed={state.strike === true}
            onClick={() => actions.toggleMark('strike')}
          />
        )}
        <MenuButton
          label="Change Case"
          icon="doc:change-case"
          menu={() =>
            CASE_OPTIONS.map(([how, label]) => ({ label, run: () => actions.changeCase(how) }))
          }
        />
        <SplitButton
          label="Highlight"
          icon="doc:highlight"
          style={{ '--swatch': highlight } as CSSProperties}
          onClick={() => actions.setHighlight(highlight)}
          menuLabel="Highlight Color"
          menuRole="dialog"
          menuClassName="x-color-menu doc-highlight-menu"
          menu={() =>
            highlightEntries((color) => {
              if (color !== null) setHighlight(color);
              actions.setHighlight(color);
            })
          }
        />
        <SplitButton
          label="Font Color"
          icon="font-color"
          style={{ '--swatch': fontColor } as CSSProperties}
          onClick={() => actions.setColor(fontColor)}
          menuRole="dialog"
          menuClassName="x-color-menu"
          menu={() =>
            fontColorEntries((color) => {
              if (color !== null) setFontColor(color);
              actions.setColor(color);
            }, state.color)
          }
        />
        <MenuButton
          label="More Formatting Options"
          icon="more"
          chevron={false}
          menu={() => [
            { type: 'heading', label: 'More Formatting Options' },
            ...movedFont,
            {
              label: 'Subscript',
              icon: 'subscript',
              shortcut: shortcutFor('Subscript'),
              checked: state.script === 'sub',
              checkRole: 'menuitemcheckbox',
              run: () => actions.toggleScript('sub'),
            },
            {
              label: 'Superscript',
              icon: 'superscript',
              shortcut: shortcutFor('Superscript'),
              checked: state.script === 'super',
              checkRole: 'menuitemcheckbox',
              run: () => actions.toggleScript('super'),
            },
            { label: 'Clear Formatting', icon: 'clear-formats', run: actions.clearFormatting },
          ]}
        />
      </Group>
      <Group name="Paragraph">
        <SplitButton
          label="Bullets"
          icon="doc:bullets"
          pressed={list?.kind === 'bullet'}
          onClick={actions.toggleBullets}
          menuLabel="Bullet Library"
          menuClassName="doc-list-menu"
          menu={() => bulletEntries(actions)}
        />
        <SplitButton
          label="Numbering"
          icon="doc:numbering"
          pressed={list?.kind === 'number'}
          onClick={actions.toggleNumbering}
          menuLabel="Numbering Library"
          menuClassName="doc-list-menu"
          menu={() => numberingEntries(state, actions)}
        />
        {density < 2 && (
          <>
            <Button
              label="Decrease Indent"
              icon="indent-decrease"
              onClick={() => actions.indent(-1)}
            />
            <Button
              label="Increase Indent"
              icon="indent-increase"
              onClick={() => actions.indent(1)}
            />
          </>
        )}
        {density < 2 && (
          <MenuButton
            label="Text Alignment"
            icon={align?.icon ?? 'align-left'}
            keywords={ALIGNMENTS.map((a) => a.label)}
            menuLabel="Alignment"
            menu={() => [
              { type: 'heading', label: 'Alignment' },
              {
                type: 'custom',
                label: 'Alignment',
                render: () => (
                  <IconTiles
                    label="Alignment"
                    columns={4}
                    tiles={ALIGNMENTS.map(({ label, icon, value }) => ({
                      name: label,
                      icon,
                      checked: state.align === value,
                      run: () => actions.setAlign(value),
                    }))}
                  />
                ),
              },
            ]}
          />
        )}
        <SplitButton
          label="Border Options"
          icon={PARAGRAPH_BORDERS.find((b) => b.name === border)?.icon}
          keywords={PARAGRAPH_BORDERS.map((b) => b.name)}
          onClick={() => pickBorder(border)}
          menuClassName="doc-borders-menu"
          menu={() => paragraphBordersMenu(pickBorder)}
        />
        <SplitButton
          label="Paragraph Shading"
          icon="fill-color"
          style={{ '--swatch': shadingColor ?? 'transparent' } as CSSProperties}
          onClick={() => pickShading(shadingColor)}
          menuRole="dialog"
          menuClassName="x-color-menu"
          menu={() =>
            wordColorEntries(pickShading, {
              title: 'Paragraph Shading',
              none: 'No Color',
              value: shading,
            })
          }
        />
        {density < 1 && (
          <>
            <MenuButton
              label="Line Spacing"
              icon="doc:line-spacing"
              menu={() => lineSpacingEntries(state, actions)}
            />
            <Button
              label="Paragraph Options"
              icon="doc:paragraph-options"
              onClick={openParagraph}
            />
          </>
        )}
        <MenuButton
          label="More Paragraph Options"
          icon="more"
          chevron={false}
          menu={() => [
            { type: 'heading', label: 'More Paragraph Options' },
            ...movedParagraph,
            {
              label: 'Special Indent',
              icon: 'doc:indent-first',
              submenu: () => [
                { type: 'heading', label: 'Special Indent' },
                {
                  label: 'None',
                  icon: 'align-left',
                  checked: firstIndent === 0,
                  run: () => specialIndent('none'),
                },
                {
                  label: 'First Line',
                  icon: 'doc:indent-first',
                  checked: firstIndent > 0,
                  run: () => specialIndent('first'),
                },
                {
                  label: 'Hanging',
                  icon: 'doc:indent-hanging',
                  checked: firstIndent < 0,
                  run: () => specialIndent('hanging'),
                },
              ],
            },
            {
              label: 'Left-to-Right Text Direction',
              icon: 'doc:left-to-right',
              checked: !bidi,
              run: () => formatParagraphs({ bidi: false }),
            },
            {
              label: 'Right-to-Left Text Direction',
              icon: 'doc:right-to-left',
              checked: bidi === true,
              run: () => formatParagraphs({ bidi: true }),
            },
            {
              label: 'Show/Hide ¶',
              icon: 'doc:show-marks',
              shortcut: shortcutFor('Show/Hide ¶'),
              checked: showMarks,
              checkRole: 'menuitemcheckbox',
              run: () => docState.set({ showMarks: !showMarks }),
            },
          ]}
        />
      </Group>
      <Group name="Styles">
        <ComboBox
          label="Styles"
          value={look?.displayName ?? state.style ?? ''}
          width={120}
          menuClassName="doc-styles-menu"
          menu={() => styleEntries(state, actions, docState)}
          onCommit={(typed) => {
            const name = typed.toLowerCase();
            const style = docState
              .view()
              .styles.find(
                (s) => s.name.toLowerCase() === name || s.displayName?.toLowerCase() === name,
              );
            if (style) actions.setStyle(style.name);
          }}
        />
      </Group>
      <Group name="Editing">
        {searching ? (
          <SplitButton
            label="Find"
            icon="find"
            onClick={actions.find}
            menu={() => [
              {
                label: 'Find',
                icon: 'find',
                shortcut: shortcutFor('Find'),
                run: actions.find,
              },
              { label: 'Replace', icon: 'replace', run: actions.replace },
              { label: 'Select', icon: 'doc:select', submenu: selectEntries },
            ]}
          />
        ) : (
          // Find and Replace are the built-in Find's (extensions/builtIns.ts): Select stays.
          <MenuButton label="Select" icon="doc:select" menu={() => selectEntries} />
        )}
      </Group>
    </RibbonTab>
  );
}
