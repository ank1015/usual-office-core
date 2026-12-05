import {
  createContext,
  type CSSProperties,
  useContext,
  useState,
  useSyncExternalStore,
} from 'react';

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
import { fontKey, googleFontsRevision, subscribeGoogleFonts } from '../fonts/googleFonts.ts';
import { CASE_OPTIONS } from './changeCase.ts';
import { DOC_SIZES, fontBoxText, parseDocSize } from './fontSize.ts';
import {
  bulletEntries,
  fontColorEntries,
  highlightEntries,
  lineSpacingEntries,
  lookStyle,
  numberingEntries,
  pasteEntries,
  styleEntries,
} from './menus.tsx';
import type { Align, DocRibbonProps } from './ribbonState.ts';

import { openStyles } from './StylePane.tsx';
import { openParagraph, bordersMenu } from './ParagraphDialogs.tsx';
import { applyPreset, formatParagraphs } from './paragraphCommands.ts';
import { wordColorEntries } from './menus.tsx';
import { useDocView, setDocView } from './docState.ts';

export const DocRibbonContext = createContext<DocRibbonProps | null>(null);

function useDocRibbon(): DocRibbonProps {
  const props = useContext(DocRibbonContext);
  if (props === null) throw new Error('DocHome is drawn by DocRibbon.');
  return props;
}

const ALIGNMENTS: { label: string; icon: string; value: Align; shortcut: string }[] = [
  { label: 'Align Left', icon: 'align-left', value: 'left', shortcut: 'mod+l' },
  { label: 'Center', icon: 'align-center', value: 'center', shortcut: 'mod+e' },
  { label: 'Align Right', icon: 'align-right', value: 'right', shortcut: 'mod+r' },
  { label: 'Justify', icon: 'doc:align-justify', value: 'justify', shortcut: 'mod+j' },
];

const homeBreakpoints = ['(max-width: 1130px)', '(max-width: 990px)'];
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

export function DocHome() {
  const { state, actions } = useDocRibbon();
  useSyncExternalStore(subscribeGoogleFonts, googleFontsRevision);
  // What the main parts of Text Highlight Color and Font Color apply: the last chosen, as Word's.
  const [highlight, setHighlight] = useState('#ffff00');
  const [fontColor, setFontColor] = useState('#ff0000');
  const look = state.styles.find((s) => s.name === state.style);
  const list = state.list;
  const view = useDocView();
  const active = view.selection && view.index?.paragraph(view.selection.focus.paragraph);
  const applyFont = (font: string) => {
    rememberFont(font);
    actions.setFont(font);
  };
  const fonts = (query?: string) =>
    fontListEntries((font) => fontKey(font) === fontKey(state.font ?? ''), applyFont, query);

  const density = useSyncExternalStore(watchHomeWidth, homeDensity);
  const compact = density > 0;
  const narrow = density > 1;
  const listOptions = (
    <>
      <MenuButton
        label="Multilevel List"
        icon={<span>1.₁</span>}
        menuLabel="List Library"
        menu={() => [
          { type: 'heading', label: 'List Library' },
          { label: '1. / 1.1. / 1.1.1.', run: () => applyPreset('outline') },
          { label: '1) / a) / i)', run: () => applyPreset('alternating') },
          { label: '• / ○ / ▪', run: () => applyPreset('bullets') },
        ]}
      />
      <Button label="Decrease Indent" icon="indent-decrease" onClick={() => actions.indent(-1)} />
      <Button label="Increase Indent" icon="indent-increase" onClick={() => actions.indent(1)} />
    </>
  );
  const paragraphOptions = (
    <>
      <Button
        label="Left-to-right"
        icon={<span>¶→</span>}
        pressed={!active?.bidi}
        onClick={() => formatParagraphs({ bidi: false })}
      />
      <Button
        label="Right-to-left"
        icon={<span>←¶</span>}
        pressed={active?.bidi === true}
        onClick={() => formatParagraphs({ bidi: true })}
      />
      <Button
        label="Show/Hide ¶"
        icon={<span>¶</span>}
        pressed={view.showMarks}
        onClick={() => setDocView({ showMarks: !view.showMarks })}
      />
      <Button label="Paragraph…" icon={<span>↘</span>} onClick={openParagraph} />
    </>
  );
  return (
    <RibbonTab label="Document formatting">
      <Group name="Undo">
        <SplitButton
          label="Undo"
          icon="undo"
          shortcut="mod+z"
          disabled={!state.canUndo}
          arrowDisabled={!state.canUndo && !state.canRedo}
          onClick={actions.undo}
          menu={() => [
            {
              label: 'Undo',
              icon: 'undo',
              shortcut: 'mod+z',
              disabled: !state.canUndo,
              run: actions.undo,
            },
            {
              label: 'Redo',
              icon: 'redo',
              shortcut: 'mod+y',
              disabled: !state.canRedo,
              run: actions.redo,
            },
          ]}
        />
      </Group>
      <Group
        name="Clipboard"
        more={
          <>
            <Button
              label="Cut"
              icon="cut"
              shortcut="mod+x"
              disabled={!state.canCopy}
              onClick={actions.cut}
            />
            <Button
              label="Copy"
              icon="copy"
              shortcut="mod+c"
              disabled={!state.canCopy}
              onClick={actions.copy}
            />
          </>
        }
      >
        <SplitButton
          label="Paste"
          icon="paste"
          shortcut="mod+v"
          onClick={() => actions.paste('keep')}
          menu={() => pasteEntries(actions.paste)}
        />

        <Button
          label="Format Painter"
          icon="format-painter"
          pressed={state.painting === true}
          onClick={() => actions.formatPainter()}
          onDoubleClick={() => actions.formatPainter(true)}
        />
      </Group>
      <Group
        name="Font"
        more={
          <>
            <Button
              label="Clear All Formatting"
              icon="clear-formats"
              onClick={actions.clearFormatting}
            />

            <Button
              label="Subscript"
              icon="subscript"
              shortcut="mod+="
              pressed={state.script === 'sub'}
              onClick={() => actions.toggleScript('sub')}
            />
            <Button
              label="Superscript"
              icon="superscript"
              shortcut="mod+shift+="
              pressed={state.script === 'super'}
              onClick={() => actions.toggleScript('super')}
            />
          </>
        }
      >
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
          label="Increase Font Size"
          icon="grow-font"
          shortcut="mod+shift+>"
          onClick={() => actions.stepSize(1)}
        />
        <Button
          label="Decrease Font Size"
          icon="shrink-font"
          shortcut="mod+shift+<"
          onClick={() => actions.stepSize(-1)}
        />

        <Button
          label="Bold"
          icon="bold"
          shortcut="mod+b"
          pressed={state.bold === true}
          onClick={() => actions.toggleMark('bold')}
        />
        <Button
          label="Italic"
          icon="italic"
          shortcut="mod+i"
          pressed={state.italic === true}
          onClick={() => actions.toggleMark('italic')}
        />
        <Button
          label="Underline"
          icon="underline"
          shortcut="mod+u"
          pressed={state.underline === true}
          onClick={() => actions.toggleMark('underline')}
        />

        <Button
          label="Strikethrough"
          icon="strikethrough"
          pressed={state.strike === true}
          onClick={() => actions.toggleMark('strike')}
        />
        <MenuButton
          label="Change Case"
          icon="doc:change-case"
          menu={() =>
            CASE_OPTIONS.map(([how, label]) => ({ label, run: () => actions.changeCase(how) }))
          }
        />
        <SplitButton
          label="Highlight Color"
          icon="doc:highlight"
          style={{ '--swatch': highlight } as CSSProperties}
          onClick={() => actions.setHighlight(highlight)}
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
      </Group>
      <Group
        name="Paragraph"
        more={
          compact ? (
            <>
              {narrow && listOptions}
              {paragraphOptions}
            </>
          ) : undefined
        }
      >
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
          menu={() => numberingEntries(actions)}
        />
        {!narrow && listOptions}
        {ALIGNMENTS.map(({ label, icon, value, shortcut }) => (
          <Button
            key={value}
            label={label}
            icon={icon}
            shortcut={shortcut}
            pressed={state.align === value}
            onClick={() => actions.setAlign(value)}
          />
        ))}
        <MenuButton
          label="Line and Paragraph Spacing"
          icon="doc:line-spacing"
          menu={() => lineSpacingEntries(state, actions)}
        />
        {!compact && paragraphOptions}
        <MenuButton
          label="Paragraph Shading"
          icon="fill-color"
          menuClassName="x-color-menu"
          menu={() =>
            wordColorEntries((color) => formatParagraphs({ shading: color }), {
              title: 'Paragraph Shading',
              none: 'No Color',
              value: active?.shading,
            })
          }
        />
        <MenuButton label="Borders" icon="border-all" menu={bordersMenu} />
      </Group>
      <Group name="Styles">
        <MenuButton
          label="Styles"
          icon={
            <span className="doc-style-name" style={look && lookStyle(look, 14)}>
              {look?.displayName ?? state.style ?? ''}
            </span>
          }
          menuClassName="doc-styles-menu"
          menu={() => styleEntries(state, actions)}
        />
        <Button label="Styles Pane" icon={<span>↘</span>} onClick={openStyles} />
      </Group>
      <Group name="Editing">
        <Button label="Find" icon="find" shortcut="mod+f" onClick={actions.find} />
        <Button label="Replace" icon="replace" shortcut="mod+h" onClick={actions.replace} />
        <MenuButton
          label="Select"
          icon="doc:select"
          menu={() => [
            {
              label: 'Select All',
              icon: 'doc:select',
              shortcut: 'mod+a',
              run: actions.selectAll,
            },
          ]}
        />
      </Group>
    </RibbonTab>
  );
}
