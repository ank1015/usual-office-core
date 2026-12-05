import type { CSSProperties } from 'react';
import type { Picture } from './files.ts';
import { dataUrlForImage } from '../../image.ts';
import type { MenuEntry } from '../../editor/ribbon/menu.tsx';

type Effect = NonNullable<NonNullable<Picture['appearance']>['effect']>;
type Style = [name: string, width: number, color: string, geometry?: string, effect?: Effect];
const white = '#FFFFFF',
  black = '#171717',
  metal = '#A3A8AB';
const gallery: Style[] = [
  ['Simple Frame, White', 3, white],
  ['Beveled Matte, White', 7, white, 'rect', 'bevel'],
  ['Metal Frame', 4, metal, 'rect', 'bevel'],
  ['Drop Shadow Rectangle', 0, black, 'rect', 'shadow'],
  ['Reflected Rounded Rectangle', 0, white, 'roundRect', 'reflection'],
  ['Soft Edge Rectangle', 0, white, 'rect', 'softEdge'],
  ['Double Frame, Black', 5, black],
  ['Thick Matte, Black', 8, black],
  ['Simple Frame, Black', 2, black],
  ['Beveled Oval, Black', 4, black, 'ellipse', 'bevel'],
  ['Compound Frame, Black', 6, black, 'rect', 'bevel'],
  ['Moderate Frame, Black', 4, black],
  ['Center Shadow Rectangle', 1, metal, 'rect', 'shadow'],
  ['Rounded Diagonal Corner, White', 4, white, 'round2DiagRect', 'shadow'],
  ['Snip Diagonal Corner, White', 4, white, 'snip2DiagRect'],
  ['Moderate Frame, White', 5, white],
  ['Rotated, White', 4, white, 'rect', 'shadow'],
  ['Perspective Shadow, White', 6, white, 'rect', 'shadow'],
  ['Relaxed Perspective, White', 3, white, 'roundRect', 'shadow'],
  ['Soft Edge Oval', 0, white, 'ellipse', 'softEdge'],
  ['Bevel Rectangle', 2, metal, 'rect', 'bevel'],
  ['Bevel Perspective', 4, metal, 'roundRect', 'bevel'],
  ['Reflected Bevel, White', 4, white, 'rect', 'reflection'],
  ['Metal Oval', 4, metal, 'ellipse', 'bevel'],
  ['Shadowed Oval, Black', 3, black, 'ellipse', 'shadow'],
];

export function pictureLook(picture: Picture): CSSProperties {
  const a = picture.appearance,
    b = picture.border;
  return {
    boxSizing: 'border-box',
    border: b
      ? b.width + 'pt ' + (b.style === 'single' ? 'solid' : b.style) + ' ' + b.color
      : undefined,
    borderRadius:
      a?.geometry === 'ellipse'
        ? '50%'
        : a?.geometry === 'roundRect'
          ? '12%'
          : a?.geometry === 'round2DiagRect'
            ? '16% 0'
            : undefined,
    clipPath:
      a?.geometry === 'snip2DiagRect'
        ? 'polygon(12% 0,100% 0,100% 88%,88% 100%,0 100%,0 12%)'
        : undefined,
    boxShadow:
      a?.effect === 'shadow'
        ? '2pt 3pt 5pt #0007'
        : a?.effect === 'bevel'
          ? '1pt 2pt 2pt #666'
          : undefined,
    WebkitBoxReflect:
      a?.effect === 'reflection' ? 'below 1px linear-gradient(transparent 65%,#0004)' : undefined,
    maskImage:
      a?.effect === 'softEdge'
        ? 'radial-gradient(ellipse closest-side,black 85%,transparent 102%)'
        : undefined,
  };
}
export function styleGallery(picture: Picture, apply: (picture: Picture) => void): MenuEntry[] {
  const { border: _border, appearance: _appearance, ...clear } = picture;
  return [
    {
      type: 'custom',
      label: 'Picture style gallery',
      render: (close) => (
        <div className="doc-picture-gallery">
          {gallery.map(([label, width, color, geometry = 'rect', effect]) => {
            const styled: Picture = {
              ...clear,
              appearance: { geometry, ...(effect && { effect }) },
              ...(width && { border: { width, color, style: 'single' as const } }),
            };
            return (
              <button
                key={label}
                role="menuitem"
                type="button"
                aria-label={label}
                title={label}
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => {
                  apply(styled);
                  close();
                }}
              >
                <span style={pictureLook(styled)}>
                  {picture.format === 'wmf' || picture.format === 'emf' ? (
                    '▧'
                  ) : (
                    <img src={dataUrlForImage(picture)} alt="" />
                  )}
                </span>
              </button>
            );
          })}
        </div>
      ),
    },
    { label: 'Clear Style', icon: 'clear', run: () => apply(clear) },
  ];
}
