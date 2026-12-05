// Who is on a sheet other than the one open here: a dot in each one's colour on its tab, placed
// over the tab so that its width never changes. Three at most: past that, the third says how
// many more.

import type { CSSProperties } from 'react';

import { peerColor, usePeers } from './presence.tsx';
import './presence.css';

const MOST = 3;

export function TabDots({ sheet }: { sheet: string }) {
  const peers = usePeers().filter((peer) => peer.presence.sheet === sheet);
  if (peers.length === 0) return null;
  // The ones still there first, so that "+N" counts them and not the faded.
  const shown = peers.toSorted((a, b) => Number(a.idle) - Number(b.idle));
  const around = shown.filter((peer) => !peer.idle).length;
  const dots = around > MOST ? shown.slice(0, MOST - 1) : shown.slice(0, MOST);
  return (
    <span className="presence-dots" aria-hidden="true">
      {dots.map((peer) => (
        <span
          key={peer.id}
          className="presence-dot"
          data-idle={peer.idle ? 'true' : undefined}
          style={{ '--peer': peerColor(peer.author, peer.brand) } as CSSProperties}
        />
      ))}
      {around > MOST ? <span className="presence-more">+{around - (MOST - 1)}</span> : null}
    </span>
  );
}
