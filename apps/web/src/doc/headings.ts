import { type DocIndex, textOf } from './model.ts';

export function documentHeadings(index: DocIndex | undefined) {
  return (index?.paragraphs ?? []).flatMap((paragraph) => {
    const seen = new Set<string>();
    let key: string | undefined = paragraph.style;
    let level: number | undefined;
    while (key && !seen.has(key)) {
      seen.add(key);
      const def: import('@usual-office/core').NamedStyle | undefined = index?.doc.styles?.[key];
      if (def?.outlineLevel !== undefined) {
        if (def.outlineLevel < 9) level = def.outlineLevel + 1;
        break;
      }
      const heading = /^Heading ([1-9])$/.exec(key);
      if (heading) {
        level = Number(heading[1]);
        break;
      }
      key = def?.basedOn;
    }
    if (level === undefined) return [];
    return [{ paragraph: paragraph.id, level, text: textOf(paragraph) || 'Untitled heading' }];
  });
}
