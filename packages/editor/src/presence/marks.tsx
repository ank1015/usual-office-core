// What every kind of tab draws of other people: a mark in their colour with their name on it,
// and who is in the workbook, in the header.

import type { CSSProperties, ReactNode } from 'react';

import { initialsOf, type Peer, usePeers } from './presence.ts';
import './presence.css';

/** The style that gives a mark its person's colour. */
export function peerStyle(peer: Peer, style?: CSSProperties): CSSProperties {
  return { ...style, ['--uo-peer' as string]: peer.color };
}

/** A person's name, on their mark. */
export function PeerTag({ peer, below }: { peer: Peer; below?: boolean }) {
  return (
    <span className="uo-peer-tag" data-below={below || undefined}>
      {peer.author.name}
    </span>
  );
}

/**
 * One person's marks on the tab shown: a group named for them, in their colour, which the
 * accessibility tree and tests find by name.
 */
export function PeerMarks({
  peer,
  className = 'uo-peer-marks',
  children,
}: {
  peer: Peer;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={className}
      style={peerStyle(peer)}
      role="group"
      aria-label={`${peer.author.name}'s selection`}
      data-peer={peer.author.id}
    >
      {children}
    </div>
  );
}

/** How many people are shown in the header before "+N". */
const SHOWN = 4;

/** Who else is in the workbook: their initials, in their colours. */
export function Collaborators() {
  const peers = usePeers();
  if (peers.length === 0) return null;
  const shown = peers.length > SHOWN ? peers.slice(0, SHOWN - 1) : peers;
  const more = peers.length - shown.length;
  return (
    <ul className="uo-collaborators" aria-label="People in this workbook">
      {shown.map((peer) => (
        <li
          key={peer.author.id}
          className="uo-collaborator"
          style={peerStyle(peer)}
          title={peer.author.name}
          aria-label={peer.author.name}
        >
          <span aria-hidden="true">{initialsOf(peer.author.name)}</span>
        </li>
      ))}
      {more > 0 && (
        <li
          className="uo-collaborator"
          data-more=""
          title={peers
            .slice(shown.length)
            .map((p) => p.author.name)
            .join(', ')}
          aria-label={`${more} more`}
        >
          <span aria-hidden="true">+{more}</span>
        </li>
      )}
    </ul>
  );
}
