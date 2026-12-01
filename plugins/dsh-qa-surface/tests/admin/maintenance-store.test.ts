import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { QaMaintenanceStore } from "../../src/admin/maintenance-store.js";

it("persists the schedule, filters notices, and rejects stale changes", () => {
  const root = mkdtempSync(join(tmpdir(), "qa-maintenance-test-"));
  const file = join(root, "maintenance.db");
  let now = Date.UTC(2026, 11, 1, 14);
  const minute = 60_000;
  const draft = {
    startsAt: now + minute,
    endsAt: now + 2 * minute,
    reason: "  Обновление помощника  ",
  };
  const id = randomUUID();
  const next = randomUUID();
  const cancelled = randomUUID();
  let store = new QaMaintenanceStore(file, () => now);
  try {
    expect(() =>
      store.save(id, null, { ...draft, endsAt: draft.startsAt }),
    ).toThrow(expect.objectContaining({ reason: "invalid-maintenance" }));
    expect(() => store.save(id, null, { ...draft, reason: "  " })).toThrow(
      expect.objectContaining({ reason: "invalid-maintenance" }),
    );

    store.save(id, null, draft);
    store.save(id, null, draft);
    expect(store.list()).toHaveLength(1);

    store.save(id, 1, { ...draft, reason: "Перезапуск помощника" });
    expect(() => store.cancel(id, 1)).toThrow(
      expect.objectContaining({ reason: "maintenance-changed" }),
    );

    store.save(cancelled, null, draft);
    store.cancel(cancelled, 1);
    store.save(next, null, {
      ...draft,
      startsAt: now + 3 * minute,
      endsAt: now + 4 * minute,
    });
    store.close();
    store = new QaMaintenanceStore(file, () => now);

    const notice = {
      id,
      startsAt: draft.startsAt,
      endsAt: draft.endsAt,
      reason: "Перезапуск помощника",
    };
    expect(store.notices()).toEqual([
      notice,
      expect.objectContaining({ id: next }),
    ]);
    now = draft.startsAt;
    expect(store.notices()[0]).toEqual(notice);
    now = draft.endsAt;
    expect(store.notices().map((window) => window.id)).toEqual([next]);
    expect(store.list()).toEqual([
      expect.objectContaining({ id: next }),
      ...[id, cancelled].sort().map((key) =>
        expect.objectContaining({
          id: key,
          cancelledAt: key === cancelled ? expect.any(Number) : null,
        }),
      ),
    ]);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
