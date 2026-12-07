// The canvas editor's panel primitives (spec/canvas/stage.md, "The look"), shared by every pane.
// See README.md.
export { ColorField, hexText, parseHex } from './ColorField.tsx';
export { Field, formatNumber, MIXED, NumberField, parseNumber, type ScrubPhase } from './Field.tsx';
export { IconButton, type IconButtonProps } from './IconButton.tsx';
export { FieldGrid, Section, SectionHeader } from './Section.tsx';
export { Check, Select, type SelectGroup, type SelectOption } from './Select.tsx';
export { Tabs } from './Tabs.tsx';

import './dialog.css';

/** The class that brings a canvas dialog (`RibbonDialog`) to the panels' scale. */
export const DIALOG = 'cv-dialog';
