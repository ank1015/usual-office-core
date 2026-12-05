import { useSyncExternalStore } from 'react';
export type Route = { page: 'workspace' } | { page: 'doc'; id: string };
export function parseRoute(hash: string): Route {
  const id = /^#\/doc\/([^/]+)$/.exec(hash)?.[1];
  return id ? { page: 'doc', id: decodeURIComponent(id) } : { page: 'workspace' };
}
export function hrefOf(route: Route) {
  return route.page === 'workspace' ? '#/' : '#/doc/' + encodeURIComponent(route.id);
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
