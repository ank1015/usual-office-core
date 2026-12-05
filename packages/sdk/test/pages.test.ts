import { describe, expect, test } from 'vitest';

import { carryIds, elementEdits, sitesNotAllowed, withoutIds } from '../src/pages.ts';
import { bookOf, metaOf, NOW, scriptWorld } from './harness.ts';

const PAGE = `<!doctype html>
<html>
<head><title>Shop</title><script src="https://cdn.jsdelivr.net/npm/chart.js"></script></head>
<body>
  <h1 class="title">Quarter summary</h1>
  <p>Sales rose &amp; costs fell.</p>
  <section><p>Inner</p><p>Second</p></section>
</body>
</html>`;

function world() {
  const book = bookOf({ Data: [['Region'], ['EU']] });
  book.apply({ type: 'addTab', id: 'page-1', name: 'Live', kind: 'html' });
  book.apply({ type: 'setPage', sheet: 'page-1', html: PAGE });
  // A person's comment on the heading, by its ID.
  const heading = /<h1 data-uid="([^"]+)"/.exec(book.page('page-1').html)?.[1] ?? '';
  book.apply({
    type: 'addComment',
    sheet: 'page-1',
    row: 0,
    col: 0,
    element: heading,
    id: 'thread-1',
    author: 'Ada',
    text: 'Make this bigger',
    at: NOW,
  });
  return { book, heading, ...scriptWorld([{ meta: metaOf('book-1', 'Shop'), book }]) };
}

const open = `const wb = await workbooks.open('book-1'); const live = wb.page('Live');`;

describe('pages', () => {
  test('read as written, without the IDs of their elements', async () => {
    const { run } = world();
    expect(await run(`${open} return live.html;`)).toBe(PAGE);
  });

  test('a piece edited is one element edit, and the element keeps its ID and its comment', async () => {
    const { run, ops, book, heading } = world();
    const result = await run(`${open}
      const problems = live.editHtml('Quarter summary', 'Q3 summary');
      return { problems, at: live.comments[0].at, html: live.html };
    `);
    expect(result).toEqual({
      problems: {
        sites: [{ site: 'cdn.jsdelivr.net', used: 'https://cdn.jsdelivr.net/npm/chart.js' }],
      },
      at: '<h1 class="title"> Q3 summary',
      html: PAGE.replace('Quarter summary', 'Q3 summary'),
    });
    expect(ops('book-1')).toEqual([
      { type: 'setElementContent', sheet: 'page-1', element: heading, html: 'Q3 summary' },
    ]);
    expect(book.comments('page-1')[0]?.element).toBe(heading);
  });

  test("an attribute changed is the element's attribute edit", async () => {
    const { run, ops, heading } = world();
    await run(`${open} live.editHtml('class="title"', 'class="title big" lang="en"');`);
    expect(ops('book-1')).toEqual([
      {
        type: 'setElementAttribute',
        sheet: 'page-1',
        element: heading,
        name: 'class',
        value: 'title big',
      },
      { type: 'setElementAttribute', sheet: 'page-1', element: heading, name: 'lang', value: 'en' },
    ]);
  });

  test('a page written whole keeps the IDs of the elements it keeps', async () => {
    const { run, ops, book, heading } = world();
    const result = await run(`${open}
      wb.allowSite('cdn.jsdelivr.net');
      const html = live.html.replace('<p>Inner</p>', '<p>Inner</p><ul><li>New</li></ul>');
      return live.setHtml(html);
    `);
    expect(result).toBeUndefined();
    expect(ops('book-1').map((op) => op.type)).toEqual(['allowDomain', 'setPage']);
    const html = book.page('page-1').html;
    expect(html).toContain(`<h1 data-uid="${heading}" class="title">`);
    expect(withoutIds(html)).toBe(
      PAGE.replace('<p>Inner</p>', '<p>Inner</p><ul><li>New</li></ul>'),
    );
    expect(book.comments('page-1')[0]?.element).toBe(heading);
  });

  test('editHtml is refused when the piece is not there, or is there twice', async () => {
    const { run } = world();
    await expect(run(`${open} live.editHtml('Nothing like it', 'x');`)).rejects.toThrow(
      'The page has no "Nothing like it"',
    );
    await expect(run(`${open} live.editHtml('<p>', '<p class="x">');`)).rejects.toThrow(
      '"<p>" is in the page 3 times',
    );
    const html = await run(
      `${open} live.editHtml('<p>', '<p class="x">', { all: true }); return live.html;`,
    );
    expect((html as string).match(/<p class="x">/g)).toHaveLength(3);
  });

  test('preview is a promise of a link, which the server makes for the page named', async () => {
    const { run, previews, ops } = world();
    const result = await run(`${open}
      const pending = live.preview();
      const isPromise = typeof pending.then === 'function';
      return { isPromise, ...(await pending) };
    `);
    expect(result).toEqual({
      isPromise: true,
      url: 'https://usualoffice.com/#/render/key-1',
      expires: '2026-12-01T10:00:00.000Z',
    });
    expect(previews).toEqual([{ wb: 'book-1', tab: 'page-1' }]);
    expect(ops('book-1')).toEqual([]);
  });

  test('threads are read, replied to and resolved; a sheet gets a new one', async () => {
    const { run, ops } = world();
    const result = await run(`${open}
      const [thread] = live.comments;
      thread.reply('Done');
      thread.resolve();
      const data = wb.sheet('Data');
      const started = data.addComment('B2', 'Is this right?');
      return {
        thread: { id: thread.id, resolved: thread.resolved, messages: thread.messages },
        started: { at: started.at, messages: data.comments[0].messages.map((m) => m.text) },
        json: started,
      };
    `);
    expect(result).toEqual({
      thread: {
        id: 'thread-1',
        resolved: true,
        messages: [
          { author: 'Ada', text: 'Make this bigger', time: '2026-12-01T09:00:00.000Z' },
          { author: 'Agent', text: 'Done', time: '2026-12-01T09:00:00.000Z' },
        ],
      },
      started: { at: 'B2', messages: ['Is this right?'] },
      json: {
        id: 'n2',
        at: 'B2',
        resolved: false,
        messages: [{ author: 'Agent', text: 'Is this right?', time: '2026-12-01T09:00:00.000Z' }],
      },
    });
    expect(ops('book-1').map((op) => op.type)).toEqual([
      'replyComment',
      'resolveThread',
      'addComment',
    ]);
  });
});

describe('page HTML, as text', () => {
  test('IDs are carried to the elements kept, by their tags, and by kind where attributes changed', () => {
    const before =
      '<main data-uid="u1"><h1 data-uid="u2">A</h1><p data-uid="u3" class="x">B</p></main>';
    expect(carryIds(before, '<main><h1>A!</h1><p class="y">B</p><p>C</p></main>')).toBe(
      '<main data-uid="u1"><h1 data-uid="u2">A!</h1><p data-uid="u3" class="y">B</p><p>C</p></main>',
    );
    expect(elementEdits('s', before, before.replace('>B<', '>Bee<'))).toEqual([
      { type: 'setElementContent', sheet: 's', element: 'u3', html: 'Bee' },
    ]);
    // Something added between elements: the page is written whole.
    expect(elementEdits('s', before, before.replace('</main>', '<hr></main>'))).toBeUndefined();
  });

  test('sites used and not allowed: not links people follow, nor namespaces', () => {
    const html = `<a href="https://news.example.org/a">x</a>
      <img src="//images.example.com/x.png"><svg xmlns="http://www.w3.org/2000/svg"></svg>
      <script>fetch('https://api.example.com/v1'); // see docs.example.net</script>
      <style>body { background: url(https://cdn.example.com/bg.png) }</style>`;
    expect(sitesNotAllowed(html, ['*.example.com'])).toEqual([]);
    expect(sitesNotAllowed(html, ['images.example.com']).map((s) => s.site)).toEqual([
      'api.example.com',
      'cdn.example.com',
    ]);
  });
});
