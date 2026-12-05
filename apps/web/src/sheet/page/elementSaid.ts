// An element of a page as people would say it: its kind and the start of its text, worded as the
// engine's history says elements (`said` in crates/core/src/page/mod.rs): "the heading “Title”".
// What a comment thread on a page is on (decision 0024).

const ID = 'data-uid';

/** The most of an element's text said, in characters, before "…". */
const SAID = 40;

function kindOf(tag: string): string {
  switch (tag) {
    case 'h1':
    case 'h2':
    case 'h3':
    case 'h4':
    case 'h5':
    case 'h6':
      return 'the heading';
    case 'p':
      return 'the paragraph';
    case 'img':
      return 'the image';
    case 'a':
      return 'the link';
    case 'button':
      return 'the button';
    case 'section':
    case 'article':
    case 'header':
    case 'footer':
    case 'main':
    case 'aside':
    case 'nav':
      return 'the section';
    case 'table':
      return 'the table';
    case 'ul':
    case 'ol':
      return 'the list';
    case 'li':
      return 'the list item';
    case 'body':
      return "the page's body";
    case 'svg':
      return 'the drawing';
    case 'span':
    case 'b':
    case 'strong':
    case 'i':
    case 'em':
    case 'small':
    case 'label':
      return 'the text';
    default:
      return 'the box';
  }
}

export function clip(text: string): string {
  const chars = [...text];
  return chars.length > SAID ? `${chars.slice(0, SAID).join('')}…` : text;
}

/** An element said: `tag` lowercased; its text, or else its `alt`, quoted after its kind. */
export function said(tag: string, text: string, alt?: string | null): string {
  const kind = kindOf(tag);
  const words = text.split(/\s+/).filter(Boolean).join(' ');
  if (words !== '') return `${kind} “${clip(words)}”`;
  if (alt != null && alt !== '') return `${kind} “${clip(alt)}”`;
  return kind;
}

/** Where a thread is, as its card in the Comments pane says it. */
export function threadOn(element: string | undefined): string {
  return element === undefined ? 'On an element taken out' : `On ${element}`;
}

/** Each element with an ID in a page's HTML, said, in the order they are in it. */
export type ElementsSaid = Map<string, string>;

let last: { html: string; elements: ElementsSaid } | undefined;

export function elementsSaid(html: string): ElementsSaid {
  if (last?.html === html) return last.elements;
  const document = new DOMParser().parseFromString(html, 'text/html');
  const elements: ElementsSaid = new Map();
  for (const element of document.querySelectorAll(`[${ID}]`)) {
    const id = element.getAttribute(ID);
    if (id === null || elements.has(id)) continue;
    // Its text, but not what its scripts and styles hold.
    const copy = element.cloneNode(true) as Element;
    for (const hidden of copy.querySelectorAll('script, style, template')) hidden.remove();
    elements.set(
      id,
      said(element.tagName.toLowerCase(), copy.textContent, element.getAttribute('alt')),
    );
  }
  last = { html, elements };
  return elements;
}
