// The agents' workbooks in their rooms: the Durable Object per file of Phase 3 (being built
// beside this, `WorkbookRoom`, bound as `ROOMS`), which keeps the file's one order of changes and
// sends each to every connected device. An agent's change goes through the same order as a
// device's, so it is seen live, credited and undoable like anyone's.
//
// What this needs from the room, as RPC methods on its stub (`AgentRoom` below):
//
// - `snapshot()`: the workbook as the order has placed it, its file (`Workbook.toJson`) at its
//   `seq`. The tools read it in this Worker's engine.
// - `applyAsAgent(envelope, base, agent)`: places the change only on the version it was made
//   on. A stale answer lets the run catch up and submit again. Once placed, its cursor
//   is sent to every device as a `peer`. Access is checked in D1.
// - `create(fileId, content, changes)`: as the files API makes a room for a new file.
// - `tabs()`: the workbook's tabs, each one's name and kind, for a list of files.
// - `agentPresence(agent)`: where the agent's tools read, sent to every device as a `peer`, until
//   it has made no tool call for a minute.
//
// Until the room has them (no `ROOMS` binding, or not these methods), the tools say workbooks
// on the server aren't available yet.

import { type Envelope, Workbook } from '@usual-office/core';

import type { Env } from '../env.ts';
import { type Agent, type AgentPresence, MAX_SINCE, type WorkbookStore } from './access.ts';
import type { Submitted } from './submit.ts';

/** The room's methods this needs. */
export interface AgentRoom {
  snapshot(): Promise<{ seq: number; file: string }>;
  changesSince(seq: number, most: number): Promise<Envelope[]>;
  applyAsAgent(envelope: Envelope, base: number, agent: Agent): Promise<Submitted>;
  create(
    fileId: string,
    content: string,
    changes: Envelope[],
  ): Promise<{ ok: true } | { ok: false; code: string; message: string }>;
  tabs(): Promise<{ name: string; kind: 'sheet' | 'html' | 'doc' }[]>;
  agentPresence(agent: AgentPresence): Promise<void>;
}

type Rooms = { idFromName(name: string): DurableObjectId; get(id: DurableObjectId): unknown };

export class RoomsUnavailable extends Error {
  constructor() {
    super("Workbooks on the server aren't available yet.");
    this.name = 'RoomsUnavailable';
  }
}

export function roomStore(env: Env): WorkbookStore {
  // Read without naming the room's class, which this module does not depend on.
  const rooms = (env as { ROOMS?: Rooms }).ROOMS;
  const room = (file: string): AgentRoom => {
    if (rooms === undefined) throw new RoomsUnavailable();
    return rooms.get(rooms.idFromName(file)) as AgentRoom;
  };
  return {
    async create(file, content) {
      let made = content;
      if (made === undefined) {
        using workbook = Workbook.create();
        made = workbook.toJson();
      }
      const created = await room(file).create(file, made, []);
      if (!created.ok) throw new Error(`The workbook was not made: ${created.message}`);
    },
    async tabs(file) {
      const tabs = await room(file).tabs();
      return tabs.map((tab) => ({ name: tab.name, kind: tab.kind === 'html' ? 'page' : tab.kind }));
    },
    async read(file, look) {
      const { file: content, seq } = await room(file).snapshot();
      using workbook = Workbook.fromJson(content);
      return look(workbook, seq);
    },
    since: (file, version) => room(file).changesSince(version, MAX_SINCE),
    submit: (file, envelope, base, agent) => room(file).applyAsAgent(envelope, base, agent),
    presence: (file, agent) => room(file).agentPresence(agent),
  };
}
