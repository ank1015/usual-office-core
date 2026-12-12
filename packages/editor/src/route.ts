// The address format of a workbook and a place in it: links inside documents and between
// workbooks keep it (`#/book/<id>/<tab>?...`). Going there is the host's (host.tsx).
export type Route =
  | { page: 'workspace' }
  | {
      page: 'doc';
      book: string;
      id?: string;
      at?: string;
      /** A canvas's page and frame (CANVAS-IO-002): `?page=` and `&frame=`. */
      canvasPage?: string;
      frame?: string;
      /** A canvas comment thread to open (CANVAS-COMMENT-012): `&comment=`. */
      comment?: string;
      /** A slides tab's slide (SLIDES-TAB-004): `?slide=`. */
      slide?: string;
    };
export function parseRoute(hash: string): Route {
  const [path, query] = hash.split('?');
  const match = /^#\/book\/([^/]+)(?:\/([^/]+))?$/.exec(path ?? '');
  const params = new URLSearchParams(query);
  const at = params.get('at');
  const canvasPage = params.get('page');
  const frame = params.get('frame');
  const comment = params.get('comment');
  const slide = params.get('slide');
  try {
    if (match?.[1])
      return {
        page: 'doc',
        book: decodeURIComponent(match[1]),
        ...(match[2] && { id: decodeURIComponent(match[2]) }),
        ...(at && { at }),
        ...(canvasPage && { canvasPage }),
        ...(frame && { frame }),
        ...(comment && { comment }),
        ...(slide && { slide }),
      };
  } catch {
    /* Invalid URL escape. */
  }
  return { page: 'workspace' };
}
export function hrefOf(route: Route) {
  return route.page === 'workspace'
    ? '#/'
    : '#/book/' +
        encodeURIComponent(route.book) +
        (route.id ? '/' + encodeURIComponent(route.id) : '') +
        searchOf(route);
}
function searchOf(route: Extract<Route, { page: 'doc' }>): string {
  const params = new URLSearchParams();
  if (route.canvasPage) params.set('page', route.canvasPage);
  if (route.frame) params.set('frame', route.frame);
  if (route.comment) params.set('comment', route.comment);
  if (route.slide) params.set('slide', route.slide);
  if (route.at) params.set('at', route.at);
  const text = params.toString();
  return text ? '?' + text : '';
}
