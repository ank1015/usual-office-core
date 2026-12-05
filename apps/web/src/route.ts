import { useSyncExternalStore } from 'react';
export type Route = { page: 'workspace' } | { page: 'doc'; book: string; id?: string; at?: string };
export function parseRoute(hash: string): Route {
  const [path, query] = hash.split('?');
  const match = /^#\/book\/([^/]+)(?:\/([^/]+))?$/.exec(path ?? '');
  const at = new URLSearchParams(query).get('at');
  try {
    if (match?.[1])
      return {
        page: 'doc',
        book: decodeURIComponent(match[1]),
        ...(match[2] && { id: decodeURIComponent(match[2]) }),
        ...(at && { at }),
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
        (route.at ? '?' + new URLSearchParams({ at: route.at }) : '');
}
export function navigate(route: Route): void {
  window.location.hash = hrefOf(route);
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}

export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash);
  return parseRoute(hash);
}
