// Downloading a chart as an SVG file or a PNG image, as drawn: its SVG serialized, or that SVG
// painted onto a canvas at twice its size, for a sharp image.

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  // The click has read the URL by now; the next task may let it go.
  setTimeout(() => URL.revokeObjectURL(url));
}

/** The chart's SVG as a file's text, without the tooltip of the moment. */
function svgText(svg: SVGSVGElement) {
  const copy = svg.cloneNode(true) as SVGSVGElement;
  for (const tip of copy.querySelectorAll('[role="tooltip"]')) tip.remove();
  return new XMLSerializer().serializeToString(copy);
}

/** A file name from the chart's title. */
export function fileName(title: string | undefined, extension: string) {
  const base = (title ?? '').replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Chart';
  return `${base}.${extension}`;
}

export function downloadSvg(svg: SVGSVGElement, title: string | undefined) {
  save(new Blob([svgText(svg)], { type: 'image/svg+xml' }), fileName(title, 'svg'));
}

export async function downloadPng(svg: SVGSVGElement, title: string | undefined) {
  const width = svg.width.baseVal.value;
  const height = svg.height.baseVal.value;
  const scale = 2;
  const image = new Image();
  const url = URL.createObjectURL(new Blob([svgText(svg)], { type: 'image/svg+xml' }));
  try {
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const context = canvas.getContext('2d');
    if (context === null) throw new Error('This browser cannot draw the chart as an image.');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (blob === null) throw new Error('This browser cannot make a PNG image of the chart.');
    save(blob, fileName(title, 'png'));
  } finally {
    URL.revokeObjectURL(url);
  }
}
