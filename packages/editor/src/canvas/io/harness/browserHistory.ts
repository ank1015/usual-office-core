// The present window's history as a page of its own keeps it (CANVAS-PROTO-019): each screen an
// entry of the browser's history. A host page gives it to `PresentWindow`; the editor never
// touches the page's history itself.

import type { Place, PlayerHistory } from '../../prototype/playerRules.ts';

const stateOf = (place: Place) => ({ uoProto: true, ...place });

function placeOf(state: unknown): Place | undefined {
  if (!state || typeof state !== 'object') return undefined;
  const s = state as Record<string, unknown>;
  if (s['uoProto'] !== true || typeof s['frame'] !== 'string') return undefined;
  const depth = s['depth'];
  if (typeof depth !== 'number' || !Number.isInteger(depth) || depth < 0) return undefined;
  return { frame: s['frame'], depth };
}

/** The page's browser history, for a present window. */
export function browserHistory(): PlayerHistory {
  return {
    push: (place) => history.pushState(stateOf(place), ''),
    replace: (place) => history.replaceState(stateOf(place), ''),
    back: () => history.back(),
    forward: () => history.forward(),
    listen(went) {
      const onPop = (event: PopStateEvent) => {
        const place = placeOf(event.state);
        if (place) went(place);
      };
      addEventListener('popstate', onPop);
      return () => removeEventListener('popstate', onPop);
    },
  };
}
