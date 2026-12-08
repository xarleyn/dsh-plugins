import { useEffect, useState } from "react";
import type { QaMaintenanceNotice } from "../types/maintenance.js";

const rangeFormat = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "long",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});
const offsetFormat = new Intl.DateTimeFormat("ru-RU", {
  timeZoneName: "shortOffset",
});

function utcOffset(at: number): string {
  return (
    offsetFormat.formatToParts(at).find((part) => part.type === "timeZoneName")
      ?.value ?? ""
  );
}

export function formatMaintenanceRange(window: QaMaintenanceNotice): string {
  const { startsAt, endsAt } = window;
  const startOffset = utcOffset(startsAt);
  const endOffset = utcOffset(endsAt);
  return startOffset === endOffset
    ? `${rangeFormat.formatRange(startsAt, endsAt)} (${startOffset})`
    : `${rangeFormat.format(startsAt)} (${startOffset}) — ${rangeFormat.format(endsAt)} (${endOffset})`;
}

export function maintenanceLocalInput(at: number): string {
  const date = new Date(at);
  const two = (part: number) => String(part).padStart(2, "0");
  const year = String(date.getFullYear()).padStart(4, "0");
  return `${year}-${two(date.getMonth() + 1)}-${two(date.getDate())}T${two(date.getHours())}:${two(date.getMinutes())}`;
}

export function parseMaintenanceLocalInput(value: string): number {
  const at = new Date(value).getTime();
  // A local time skipped when clocks move forward otherwise silently normalizes.
  return Number.isFinite(at) && maintenanceLocalInput(at) === value ? at : NaN;
}

/** Update only at a window boundary and when a background tab returns. */
export function useMaintenanceClock(
  windows: readonly (QaMaintenanceNotice & { cancelledAt?: number | null })[],
): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const update = () => {
      clearTimeout(timer);
      const current = Date.now();
      setNow(current);
      let next = Infinity;
      for (const { startsAt, endsAt, cancelledAt } of windows) {
        if (cancelledAt != null || endsAt <= current) continue;
        next = Math.min(next, startsAt > current ? startsAt : endsAt);
      }
      if (Number.isFinite(next))
        timer = setTimeout(update, Math.min(next - current, 2_147_483_647));
    };
    update();
    document.addEventListener("visibilitychange", update);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [windows]);
  return now;
}
