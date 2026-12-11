// The app's address is the page's hash, in the editor's link format.
import { useSyncExternalStore } from 'react';

import { hrefOf, parseRoute, type Route } from '@usual-office/editor';

// The address changes synchronously. Publish it before the browser's later hashchange
// so the next pointer or keyboard event reaches the newly selected grid.
const navigation = new EventTarget();
// `replace` changes the address without a step in the browser's history.
export function navigate(route: Route, going: { replace?: boolean } = {}): void {
  if (going.replace) history.replaceState(history.state, '', hrefOf(route));
  else window.location.hash = hrefOf(route);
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

export { parseRoute };
