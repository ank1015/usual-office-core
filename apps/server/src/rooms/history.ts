// A file's history (packages/core/src/history.ts), as its room keeps it: what each change it
// placed did, said by the engine as the room applied it (`applyEnvelopeSummarized`), and the
// sheets and ranges it was made in, to find the changes to a sheet or a range of it. Decision
// 0016.
//
// Kept in the room's SQLite with the changes: `summaries`, one row a change, and `touches`, where
// each was made. A room whose changes were placed before summaries existed has none for them:
// they are worked out the first time history reaches them, by applying the changes again from
// the snapshot before them, one snapshot's changes at a time (at most SNAPSHOT_CHANGES or about
// SNAPSHOT_BYTES of them), each in a call of its own, so that one call's work stays well within
// what a Durable Object may do in a request.

import { CoreError, type Envelope, type Range, type Summary, Workbook } from '@usual-office/core';
import type { HistoryEntry, HistoryPage } from '@usual-office/core/history';

/** The tables, made when a room starts, as its others are. */
export const HISTORY_TABLES = `
  CREATE TABLE IF NOT EXISTS summaries (
    seq INTEGER PRIMARY KEY,
    id TEXT NOT NULL,
    at INTEGER NOT NULL,
    author TEXT NOT NULL,
    items TEXT NOT NULL,
    undo INTEGER NOT NULL,
    restore INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS touches (
    seq INTEGER NOT NULL,
    sheet TEXT NOT NULL,
    start_row INTEGER,
    start_col INTEGER,
    end_row INTEGER,
    end_col INTEGER
  );
  CREATE INDEX IF NOT EXISTS touches_of_change ON touches (seq);
`;

/** What the history is asked for: as `GET /api/files/:id/history` says, checked. */
export type HistoryQuery = {
  before?: number | undefined;
  limit: number;
  sheet?: string | undefined;
  /** Only with `sheet`. */
  range?: Range | undefined;
};

/** A page, or that summaries were worked out and the history is to be asked again. */
export type HistoryStep = { page: HistoryPage } | { pending: true };

type SummaryRow = {
  seq: number;
  id: string;
  at: number;
  author: string;
  items: string;
  undo: number;
  restore: number;
};

export class History {
  readonly #sql: SqlStorage;
  /** The workbook's file kept at a snapshot. */
  readonly #snapshot: (seq: number) => string;

  constructor(sql: SqlStorage, snapshot: (seq: number) => string) {
    this.#sql = sql;
    this.#snapshot = snapshot;
  }

  /** Keeps what a change placed at `seq` did. */
  keep(seq: number, envelope: Envelope, at: number, summary: Summary): void {
    this.#sql.exec(
      `INSERT OR IGNORE INTO summaries (seq, id, at, author, items, undo, restore)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      seq,
      envelope.id,
      at,
      JSON.stringify(envelope.author),
      JSON.stringify(summary.items),
      summary.undo ? 1 : 0,
      summary.restore ? 1 : 0,
    );
    for (const { sheet, range } of summary.touched) {
      this.#sql.exec(
        `INSERT INTO touches (seq, sheet, start_row, start_col, end_row, end_col)
         VALUES (?, ?, ?, ?, ?, ?)`,
        seq,
        sheet,
        range?.startRow ?? null,
        range?.startCol ?? null,
        range?.endRow ?? null,
        range?.endCol ?? null,
      );
    }
  }

  /**
   * A page of the history at `head`, or, when it reaches changes not yet said, those of one
   * snapshot's worked out, and `pending`: asked again, it goes on.
   */
  page(query: HistoryQuery, head: number): HistoryStep {
    const upper = Math.min(query.before ?? head + 1, head + 1);
    // The newest change below `upper` with no summary: every one after it has one.
    const missing =
      this.#sql
        .exec<{ seq: number | null }>(
          `SELECT MAX(changes.seq) AS seq FROM changes
           LEFT JOIN summaries ON summaries.seq = changes.seq
           WHERE summaries.seq IS NULL AND changes.seq < ?`,
          upper,
        )
        .one().seq ?? 0;
    const rows = this.#entries(query, missing, upper);
    if (rows.length <= query.limit && missing > 0) {
      this.#workOut(missing);
      return { pending: true };
    }
    return {
      page: {
        head,
        entries: rows.slice(0, query.limit).map(entryOf),
        more: rows.length > query.limit,
      },
    };
  }

  /** The kept summaries between `floor` and `upper`, newest first, one more than a page. */
  #entries(query: HistoryQuery, floor: number, upper: number): SummaryRow[] {
    const params: (string | number)[] = [upper, floor];
    let touched = '';
    if (query.sheet !== undefined) {
      touched = 'AND EXISTS (SELECT 1 FROM touches WHERE touches.seq = summaries.seq AND sheet = ?';
      params.push(query.sheet);
      const range = query.range;
      if (range !== undefined) {
        touched += ` AND start_row IS NOT NULL AND start_row <= ? AND end_row >= ?
          AND start_col <= ? AND end_col >= ?`;
        params.push(range.endRow, range.startRow, range.endCol, range.startCol);
      }
      touched += ')';
    }
    params.push(query.limit + 1);
    return this.#sql
      .exec<SummaryRow>(
        `SELECT seq, id, at, author, items, undo, restore FROM summaries
         WHERE seq < ? AND seq > ? ${touched}
         ORDER BY seq DESC LIMIT ?`,
        ...params,
      )
      .toArray();
  }

  /**
   * Works out what the changes did from the latest snapshot before `top` to `top`, applying
   * them again to the snapshot, and keeps it for those that had none.
   */
  #workOut(top: number): void {
    const from = this.#sql
      .exec<{ seq: number | null }>('SELECT MAX(seq) AS seq FROM snapshots WHERE seq < ?', top)
      .one().seq;
    const changes = this.#sql
      .exec<{ seq: number; envelope: string; at: number; said: number }>(
        `SELECT changes.seq, changes.envelope, changes.at, summaries.seq IS NOT NULL AS said
         FROM changes LEFT JOIN summaries ON summaries.seq = changes.seq
         WHERE changes.seq > ? AND changes.seq <= ? ORDER BY changes.seq`,
        from ?? 0,
        top,
      )
      .toArray();
    const workbook = from === null ? undefined : Workbook.fromJson(this.#snapshot(from));
    let broken = workbook === undefined;
    try {
      for (const row of changes) {
        const envelope = JSON.parse(row.envelope) as Envelope;
        let summary: Summary = {
          items: [],
          touched: [],
          undo: envelope.undo === true,
          restore: false,
        };
        if (!broken && workbook !== undefined) {
          try {
            if (row.said) workbook.applyEnvelope(envelope);
            else summary = workbook.applyEnvelopeSummarized(envelope).summary;
          } catch (error) {
            // Refused now, though it was placed (an engine since changed): what it and the
            // changes after it did cannot be said, and is kept as nothing, not asked again.
            if (!(error instanceof CoreError)) throw error;
            broken = true;
          }
        }
        if (!row.said) this.keep(row.seq, envelope, row.at, summary);
      }
    } finally {
      workbook?.free();
    }
  }
}

function entryOf(row: SummaryRow): HistoryEntry {
  return {
    seq: row.seq,
    id: row.id,
    at: row.at,
    author: JSON.parse(row.author) as HistoryEntry['author'],
    items: JSON.parse(row.items) as HistoryEntry['items'],
    ...(row.undo === 1 ? { undo: true } : {}),
    ...(row.restore === 1 ? { restore: true } : {}),
  };
}
