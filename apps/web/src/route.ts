import { useSyncExternalStore } from 'react';
export type Route = { page: 'workspace' } | { page: 'doc'; id: string; at?: string };
export function parseRoute(hash: string): Route {
  const [path, query] = hash.split('?');
  const id = /^#\/doc\/([^/]+)$/.exec(path ?? '')?.[1];
  const at = new URLSearchParams(query).get('at');
  return id
    ? { page: 'doc', id: decodeURIComponent(id), ...(at && { at }) }
    : { page: 'workspace' };
}
export function hrefOf(route: Route) {
  return route.page === 'workspace'
    ? '#/'
    : '#/doc/' +
        encodeURIComponent(route.id) +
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
