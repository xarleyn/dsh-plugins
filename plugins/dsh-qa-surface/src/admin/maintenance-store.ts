import { SqliteDatabase } from "@yadsh/dsh-plugin-kit/sqlite";
import { QaAccountsError } from "../accounts/errors.js";
import {
  QA_MAINTENANCE_REASON_LIMIT,
  type QaMaintenanceInput,
  type QaMaintenanceNotice,
  type QaMaintenanceWindow,
} from "../types/maintenance.js";

const NOTICE_COLUMNS = "id, starts_at AS startsAt, ends_at AS endsAt, reason";

export class QaMaintenanceStore {
  private readonly storage: SqliteDatabase;

  constructor(
    filePath: string,
    private readonly now = Date.now,
  ) {
    this.storage = new SqliteDatabase(filePath, [
      {
        version: 1,
        up: `
          CREATE TABLE maintenance_windows (
            id TEXT PRIMARY KEY,
            starts_at INTEGER NOT NULL,
            ends_at INTEGER NOT NULL CHECK(ends_at > starts_at),
            reason TEXT NOT NULL,
            revision INTEGER NOT NULL DEFAULT 1,
            cancelled_at INTEGER
          ) STRICT;
          CREATE INDEX maintenance_open_start ON maintenance_windows (starts_at, id)
            WHERE cancelled_at IS NULL;
        `,
      },
    ]);
  }

  notices(): readonly QaMaintenanceNotice[] {
    return this.storage.db
      .prepare(
        `
      SELECT ${NOTICE_COLUMNS}
      FROM maintenance_windows
      WHERE cancelled_at IS NULL AND ends_at > ?
      ORDER BY starts_at, id
    `,
      )
      .all(this.now()) as unknown as QaMaintenanceNotice[];
  }

  list(): readonly QaMaintenanceWindow[] {
    const now = this.now();
    return this.storage.db
      .prepare(
        `
      SELECT ${NOTICE_COLUMNS}, revision, cancelled_at AS cancelledAt
      FROM maintenance_windows
      ORDER BY
        CASE WHEN cancelled_at IS NULL AND ends_at > ? THEN 0 ELSE 1 END,
        CASE WHEN cancelled_at IS NULL AND ends_at > ? THEN starts_at END,
        starts_at DESC, id
    `,
      )
      .all(now, now) as unknown as QaMaintenanceWindow[];
  }

  save(id: string, revision: number | null, input: QaMaintenanceInput): void {
    const now = this.now();
    const { startsAt, endsAt, reason } = validatedInput(input, now);
    if (revision === null) {
      if (
        typeof id !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(
          id,
        )
      ) {
        throw new QaAccountsError(
          "invalid-maintenance",
          "Invalid maintenance id.",
        );
      }
      // A repeated submission after a lost response keeps a single announcement.
      const result = this.storage.db
        .prepare(
          `
        INSERT INTO maintenance_windows (id, starts_at, ends_at, reason)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET id = excluded.id
        WHERE revision = 1 AND cancelled_at IS NULL
          AND starts_at = excluded.starts_at AND ends_at = excluded.ends_at
          AND reason = excluded.reason
      `,
        )
        .run(id, startsAt, endsAt, reason);
      checkChanged(result.changes);
      return;
    }
    const result = this.storage.db
      .prepare(
        `
      UPDATE maintenance_windows
      SET starts_at = ?, ends_at = ?, reason = ?, revision = revision + 1
      WHERE id = ? AND revision = ? AND cancelled_at IS NULL AND ends_at > ?
    `,
      )
      .run(startsAt, endsAt, reason, id, revision, now);
    checkChanged(result.changes);
  }

  cancel(id: string, revision: number): void {
    const now = this.now();
    const result = this.storage.db
      .prepare(
        `
      UPDATE maintenance_windows SET cancelled_at = ?, revision = revision + 1
      WHERE id = ? AND revision = ? AND cancelled_at IS NULL AND ends_at > ?
    `,
      )
      .run(now, id, revision, now);
    checkChanged(result.changes);
  }

  close(): void {
    this.storage.close();
  }
}

function validEpoch(value: number): boolean {
  return Number.isSafeInteger(value) && Math.abs(value) <= 8.64e15;
}

function validatedInput(
  input: QaMaintenanceInput,
  now: number,
): QaMaintenanceInput {
  const { startsAt, endsAt, reason } = input ?? {};
  const description = typeof reason === "string" ? reason.trim() : "";
  if (
    !validEpoch(startsAt) ||
    !validEpoch(endsAt) ||
    startsAt >= endsAt ||
    endsAt <= now ||
    description.length === 0 ||
    description.length > QA_MAINTENANCE_REASON_LIMIT
  ) {
    throw new QaAccountsError(
      "invalid-maintenance",
      "Invalid maintenance window.",
    );
  }
  return { startsAt, endsAt, reason: description };
}

function checkChanged(changes: number | bigint): void {
  if (Number(changes) !== 1) {
    throw new QaAccountsError(
      "maintenance-changed",
      "Maintenance window has changed.",
    );
  }
}
