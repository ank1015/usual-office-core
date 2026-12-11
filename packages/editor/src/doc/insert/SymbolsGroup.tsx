import { lazy, Suspense } from 'react';
import { rememberSymbol } from './recentSymbols.ts';
import { openEquation } from './Equation.tsx';
import {
  Button,
  Group,
  MenuButton,
  Tiles,
  RibbonDialog,
  openDialog,
} from '../../editor/ribbon/controls.tsx';
import { typeText } from '../edits.ts';
import { commonEmoji } from './commonEmoji.ts';
import { insertEdit, insertionMarks } from './insertEdit.ts';

const SymbolDialog = lazy(() =>
  import('./SymbolDialog.tsx').then((m) => ({ default: m.SymbolDialog })),
);
const EmojiPicker = lazy(() =>
  import('./EmojiPicker.tsx').then((m) => ({ default: m.EmojiPicker })),
);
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
        <Button label="Equation" icon="doc:equation" text onClick={() => openEquation()} />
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
                  columns={5}
                  name={(symbol) => symbol}
                  render={(symbol) => symbol}
                  onPick={(glyph) => insertSymbol(glyph)}
                  className="doc-symbol-tiles"
                />
              ),
            },
            { type: 'divider' },
            {
              label: 'More Symbols',
              icon: 'doc:symbol',
              run: () =>
                openDialog((close) => (
                  <Suspense fallback={null}>
                    <SymbolDialog close={close} pick={insertSymbol} />
                  </Suspense>
                )),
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
                  items={commonEmoji}
                  columns={5}
                  name={([, name]) => name}
                  render={([glyph]) => glyph}
                  onPick={([glyph]) => insertGlyph(glyph)}
                  className="doc-emoji-tiles"
                />
              ),
            },
            { type: 'divider' },
            {
              label: 'More Emojis',
              icon: 'doc:emoji',
              run: () =>
                openDialog((close) => (
                  <RibbonDialog title="More Emojis" close={close} closeLabel="Close">
                    <Suspense fallback={null}>
                      <EmojiPicker
                        pick={(glyph) => {
                          close();
                          insertGlyph(glyph);
                        }}
                      />
                    </Suspense>
                  </RibbonDialog>
                )),
            },
          ]}
        />
      </Group>
    </>
  );
}
