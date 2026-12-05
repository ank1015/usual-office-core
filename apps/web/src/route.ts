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
// The address changes synchronously. Publish it before the browser's later hashchange
// so the next pointer or keyboard event reaches the newly selected grid.
const navigation = new EventTarget();
export function navigate(route: Route): void {
  window.location.hash = hrefOf(route);
  navigation.dispatchEvent(new Event('navigate'));
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange);
  navigation.addEventListener('navigate', onChange);
  return () => {
    window.removeEventListener('hashchange', onChange);
    navigation.removeEventListener('navigate', onChange);
  };
}

export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash);
  return parseRoute(hash);
}
