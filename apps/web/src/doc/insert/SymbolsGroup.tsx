import { RibbonDialog, openDialog } from '../../editor/ribbon/controls.tsx';
import { SymbolDialog, rememberSymbol } from './SymbolDialog.tsx';
import { openEquation } from './Equation.tsx';
import { Button, Group, MenuButton, Tiles } from '../../editor/ribbon/controls.tsx';
import { typeText } from '../edits.ts';
import { EmojiPicker } from './EmojiPicker.tsx';
import { insertEdit, insertionMarks } from './insertEdit.ts';

const SYMBOLS = [...'•€£¥©®™±≠≤≥÷×∞µαβπΩΣ°Δ☺♥₹'];

function insertGlyph(glyph: string, font?: string) {
  insertEdit((index, documentId, at) =>
    typeText(index, at, glyph, { ...insertionMarks(index, at), ...(font && { font }) }),
  );
}

function insertSymbol(glyph: string, font?: string) {
  rememberSymbol(glyph);
  insertGlyph(glyph, font);
}
export function SymbolsGroup() {
  return (
    <>
      <Group name="Symbols">
        <Button label="Equation" icon={<span>π</span>} onClick={() => openEquation()} />
        <MenuButton
          label="Symbol"
          icon="doc:symbol"
          menu={() => [
            {
              type: 'custom',
              label: 'Common symbols',
              render: () => (
                <Tiles
                  items={SYMBOLS}
                  columns={5}
                  name={(symbol) => symbol}
                  render={(symbol) => symbol}
                  onPick={insertSymbol}
                  className="doc-symbol-tiles"
                />
              ),
            },
            {
              label: 'More Symbols',
              run: () => openDialog((close) => <SymbolDialog close={close} pick={insertSymbol} />),
            },
          ]}
        />
      </Group>
      <Group name="Emojis">
        <MenuButton
          label="Emoji"
          icon="doc:emoji"
          menu={() => [
            {
              type: 'custom',
              label: 'Emoji picker',
              render: () => (
                <Tiles
                  items={Array.from('😀😃😄😁😆😅😂🤣😊😇🙂🙃😉😌😍🥰😘😋😎🤩🥳😮😢🤔😴')}
                  columns={5}
                  name={(g) => g}
                  render={(g) => g}
                  onPick={(g) => insertGlyph(g)}
                />
              ),
            },
            {
              label: 'More Emojis',
              run: () =>
                openDialog((close) => (
                  <RibbonDialog title="More Emojis" close={close} closeLabel="Close">
                    <EmojiPicker
                      pick={(glyph) => {
                        close();
                        insertGlyph(glyph);
                      }}
                    />
                  </RibbonDialog>
                )),
            },
          ]}
        />
      </Group>
    </>
  );
}
