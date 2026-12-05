// The top-level domains a bare host (`example.com`) is taken as a link with, when typed: the
// common ones, so that a file name (`notes.txt`) or a version (`v1.2`) stays text.
const DOMAINS =
  'com|org|net|edu|gov|mil|int|io|co|ai|app|dev|info|biz|me|us|uk|ca|au|de|fr|es|it|nl|se|no|fi|dk|ch|at|be|pl|pt|ie|jp|cn|in|br|mx|ru|nz|za|kr|sg|hk|tv|ly|so';
const WEB = /^(?:https?|ftp):\/\/[^\s/?#]+\S*$/i;
const WWW = /^www\.[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d+)?(?:[/?#]\S*)?$/i;
const HOST = new RegExp(`^(?:[a-z0-9-]+\\.)+(?:${DOMAINS})(?::\\d+)?(?:[/?#]\\S*)?$`, 'i');
const MAIL = /^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/i;

/** Excel's longest link, which the engine keeps to. */
const MAX_URL = 2079;

/**
 * The link a cell's typed or pasted text makes, as Sheets makes one: a web or mail address, the
 * whole text and nothing else.
 */
export function typedLink(input: string): string | undefined {
  const text = input.trim();
  if (text.length === 0 || text.length > MAX_URL) return;
  if (WEB.test(text) || WWW.test(text) || HOST.test(text) || MAIL.test(text)) return text;
}
