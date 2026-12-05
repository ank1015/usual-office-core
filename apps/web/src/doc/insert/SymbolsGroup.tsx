import { Group, MenuButton, Tiles } from '../../editor/ribbon/controls.tsx';
import { typeText } from '../edits.ts';
import { EmojiPicker } from './EmojiPicker.tsx';
import { insertEdit, insertionMarks } from './insertEdit.ts';

const SYMBOLS = [...'©®™§¶€£¥°±×÷≠≤≥∞…—–•→←'];

function insertGlyph(glyph: string) {
  insertEdit((index, documentId, at) => typeText(index, at, glyph, insertionMarks(index, at)));
}

export function SymbolsGroup() {
  return (
    <>
      <Group name="Symbols">
        <MenuButton
          label="Symbol"
          icon="doc:symbol"
          text
          menu={() => [
            {
              type: 'custom',
              label: 'Common symbols',
              render: () => (
                <Tiles
                  items={SYMBOLS}
                  columns={6}
                  name={(symbol) => symbol}
                  render={(symbol) => symbol}
                  onPick={insertGlyph}
                  className="doc-symbol-tiles"
                />
              ),
            },
          ]}
        />
      </Group>
      <Group name="Emojis">
        <MenuButton
          label="Emoji"
          icon="doc:emoji"
          text
          menu={() => [
            {
              type: 'custom',
              label: 'Emoji picker',
              render: () => <EmojiPicker pick={insertGlyph} />,
            },
          ]}
        />
      </Group>
    </>
  );
}
