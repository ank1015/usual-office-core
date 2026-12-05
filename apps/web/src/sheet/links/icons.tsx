// The icons of the link box and the link chip that the toolbar's sprite has not, drawn as its
// are: 20 by 20, stroked in the text's colour.

const paths = {
  text: 'M4 5.5h12M10 5.5v10',
  copy: 'M7.5 7.5h8v8h-8zM4.5 12.5v-8h8',
  edit: 'm4.5 15.5.6-3 8-8a1.6 1.6 0 0 1 2.4 2.4l-8 8zM11.8 5.8l2.4 2.4',
  unlink:
    'M8.5 11.5a3 3 0 0 0 4.2 0l2.8-2.8a3 3 0 0 0-4.2-4.2l-1 1M11.5 8.5a3 3 0 0 0-4.2 0l-2.8 2.8a3 3 0 0 0 4.2 4.2l1-1M4 4l12 12',
  sheet: 'M4.5 4.5h11v11h-11zM4.5 8.5h11M4.5 12h11M8.5 8.5v7',
  range: 'M4.5 4.5h11v11h-11zM10 4.5v11M4.5 10h11',
  close: 'm5.5 5.5 9 9m0-9-9 9',
} as const;

export type LinkIconName = keyof typeof paths;

export function LinkIcon({ name, size = 18 }: { name: LinkIconName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true">
      <path
        d={paths[name]}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
