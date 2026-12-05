import { useState } from 'react';

type Emoji = [glyph: string, name: string];

export const commonEmoji: Emoji[] = [
  ['😀', 'Grinning face'],
  ['😃', 'Grinning face with big eyes'],
  ['😄', 'Grinning face with smiling eyes'],
  ['😁', 'Beaming face'],
  ['😆', 'Laughing face'],
  ['😅', 'Grinning face with sweat'],
  ['😂', 'Face with tears of joy'],
  ['🤣', 'Rolling on the floor laughing'],
  ['😊', 'Smiling face with smiling eyes'],
  ['😇', 'Smiling face with halo'],
  ['🙂', 'Slightly smiling face'],
  ['🙃', 'Upside-down face'],
  ['😉', 'Winking face'],
  ['😌', 'Relieved face'],
  ['😍', 'Smiling face with heart-eyes'],
  ['🥰', 'Smiling face with hearts'],
  ['😘', 'Face blowing a kiss'],
  ['😋', 'Face savoring food'],
  ['😎', 'Smiling face with sunglasses'],
  ['🤩', 'Star-struck'],
  ['🥳', 'Partying face'],
  ['😮', 'Face with open mouth'],
  ['😢', 'Crying face'],
  ['🤔', 'Thinking face'],
  ['😴', 'Sleeping face'],
];

const GROUPS: [name: string, emoji: Emoji[]][] = [
  ['Smileys & Emotion', [...commonEmoji, ['❤️', 'Red heart']]],
  [
    'People & Body',
    [
      ['👋', 'Waving hand'],
      ['👍', 'Thumbs up'],
      ['👏', 'Clapping hands'],
      ['🙌', 'Raising hands'],
      ['🙏', 'Folded hands'],
      ['💪', 'Flexed biceps'],
    ],
  ],
  [
    'Animals & Nature',
    [
      ['🐶', 'Dog face'],
      ['🐱', 'Cat face'],
      ['🦋', 'Butterfly'],
      ['🌹', 'Rose'],
      ['🌳', 'Deciduous tree'],
      ['🌈', 'Rainbow'],
    ],
  ],
  [
    'Food & Drink',
    [
      ['🍎', 'Red apple'],
      ['🍕', 'Pizza'],
      ['🍔', 'Hamburger'],
      ['🎂', 'Birthday cake'],
      ['☕', 'Hot beverage'],
      ['🍵', 'Teacup without handle'],
    ],
  ],
  [
    'Travel & Places',
    [
      ['🚗', 'Automobile'],
      ['🚆', 'Train'],
      ['✈️', 'Airplane'],
      ['🚀', 'Rocket'],
      ['🏠', 'House'],
      ['🏝️', 'Desert island'],
    ],
  ],
  [
    'Activities',
    [
      ['🎉', 'Party popper'],
      ['🎃', 'Jack-o-lantern'],
      ['⚽', 'Soccer ball'],
      ['🏆', 'Trophy'],
      ['🎨', 'Artist palette'],
      ['🎮', 'Video game'],
    ],
  ],
  [
    'Objects',
    [
      ['💡', 'Light bulb'],
      ['📚', 'Books'],
      ['✏️', 'Pencil'],
      ['📌', 'Pushpin'],
      ['📅', 'Calendar'],
      ['💻', 'Laptop'],
    ],
  ],
  [
    'Symbols',
    [
      ['✅', 'Check mark button'],
      ['❌', 'Cross mark'],
      ['⚠️', 'Warning'],
      ['♻️', 'Recycling symbol'],
      ['❓', 'Red question mark'],
      ['➡️', 'Right arrow'],
    ],
  ],
  [
    'Flags',
    [
      ['🏁', 'Chequered flag'],
      ['🏳️', 'White flag'],
      ['🇮🇳', 'India'],
      ['🇺🇸', 'United States'],
      ['🇬🇧', 'United Kingdom'],
      ['🇪🇺', 'European Union'],
    ],
  ],
];

export function EmojiPicker({ pick }: { pick: (glyph: string) => void }) {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('All');
  const term = search.trim().toLowerCase();
  const visible = GROUPS.filter(([name]) => category === 'All' || name === category)
    .map(([group, items]) => ({
      group,
      items: items.filter(([glyph, name]) =>
        `${group} ${name} ${glyph}`.toLowerCase().includes(term),
      ),
    }))
    .filter(({ items }) => items.length > 0);

  return (
    <div className="doc-emoji-picker">
      <input
        type="search"
        aria-label="Search emoji"
        placeholder="Search emoji"
        data-focusable=""
        value={search}
        onChange={(e) => {
          setSearch(e.currentTarget.value);
          setCategory('All');
        }}
        onKeyDown={(e) => {
          if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) e.stopPropagation();
        }}
      />
      <div className="emoji-categories">
        {['All', ...GROUPS.map(([name]) => name)].map((name) => (
          <button
            type="button"
            key={name}
            aria-pressed={category === name}
            onClick={() => {
              setCategory(name);
              setSearch('');
            }}
          >
            {name}
          </button>
        ))}
      </div>
      <div className="doc-emoji-results">
        {visible.map(({ group, items }) => (
          <div key={group}>
            <div className="x-menu-heading" aria-hidden="true">
              {group}
            </div>
            <div role="group" aria-label={group}>
              {items.map(([glyph, name]) => (
                <button
                  type="button"
                  className="x-tile"
                  key={name}
                  aria-label={name}
                  title={name}
                  onClick={() => pick(glyph)}
                >
                  {glyph}
                </button>
              ))}
            </div>
          </div>
        ))}
        {visible.length === 0 ? <p role="status">No emoji found</p> : null}
      </div>
    </div>
  );
}
