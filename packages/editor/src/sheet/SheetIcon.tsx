import { sheetSpriteUrl } from '../ui/assets.ts';
const icons = [
  'caret',
  'search',
  'undo',
  'redo',
  'print',
  'paint',
  'pct',
  'bold',
  'italic',
  'strike',
  'textcolor',
  'fill',
  'borders',
  'merge',
  'align-left',
  'valign',
  'overflow',
  'rotate',
  'link',
  'comment',
  'chart',
  'filter',
  'table',
  'sigma',
  'plus',
  'minus',
  'list',
  'chev-up',
  'align-center',
  'align-right',
  'vtop',
  'vmid',
  'wrap',
  'clip',
  'back',
  'check',
  'b-all',
  'b-inner',
  'b-outer',
  'b-none',
  'b-top',
  'b-bottom',
  'b-left',
  'b-right',
  'b-h',
  'b-v',
] as const;

export type SheetIconName = (typeof icons)[number];

export function SheetIcon({ name, size = 18 }: { name: SheetIconName; size?: number }) {
  return (
    <svg width={size} height={size} aria-hidden="true">
      <use href={`${sheetSpriteUrl}#${name}`} />
    </svg>
  );
}
