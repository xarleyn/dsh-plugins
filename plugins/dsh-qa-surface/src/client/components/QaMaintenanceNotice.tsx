import { useEffect, useState } from "react";
import type { QaMaintenanceNotice as MaintenanceWindow } from "../../types/maintenance.js";
import { formatMaintenanceRange, useMaintenanceClock } from "../maintenance.js";
import type { QaMaintenanceFeed } from "../types.js";
import { QaModal } from "./QaModal.js";

const POLL_MS = 60_000;
const REQUEST_TIMEOUT_MS = 15_000;

export function QaMaintenanceNotice(props: {
  readonly feed: QaMaintenanceFeed;
  readonly token: string;
}) {
  const { feed, token } = props;
  const [windows, setWindows] = useState<readonly MaintenanceWindow[]>([]);
  const [open, setOpen] = useState(false);
  const now = useMaintenanceClock(windows);
  useEffect(() => {
    let inFlight: AbortController | undefined;
    let deadline: ReturnType<typeof setTimeout> | undefined;
    const refresh = async () => {
      if (document.hidden || inFlight !== undefined) return;
      const request = new AbortController();
      inFlight = request;
      const timeout = setTimeout(() => {
        request.abort();
        if (inFlight === request) inFlight = undefined;
      }, REQUEST_TIMEOUT_MS);
      deadline = timeout;
      try {
        const result = await feed(token, request.signal);
        if (!request.signal.aborted && result.ok) {
          setWindows(result.value);
        }
      } catch {
        // Keep the last schedule visible during a restart or reconnect.
      } finally {
        clearTimeout(timeout);
        if (inFlight === request) inFlight = undefined;
      }
    };
    void refresh();
    const interval = setInterval(() => void refresh(), POLL_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      inFlight?.abort();
      clearTimeout(deadline);
      clearInterval(interval);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [feed, token]);

  const visible = windows.filter(({ endsAt }) => endsAt > now);
  const next = visible[0];
  if (next === undefined && !open) return null;
  const ongoing = next !== undefined && next.startsAt <= now;
  return (
    <>
      {next === undefined ? null : (
        <aside className="dsh-qa-maintenance" aria-label="Техработы">
          <div className="dsh-qa-maintenance__summary" role="status">
            <strong>
              {ongoing ? "Идут техработы" : "Запланированы техработы"}
            </strong>
            <span>{formatMaintenanceRange(next)}</span>
          </div>
          <button
            type="button"
            data-testid="qa-maintenance-notice-open"
            aria-haspopup="dialog"
            onClick={() => setOpen(true)}
          >
            Подробнее
          </button>
        </aside>
      )}
      <QaModal
        open={open}
        title="Технические работы"
        closeLabel="Закрыть сведения о техработах"
        bodyLabel="Расписание техработ"
        onClose={() => setOpen(false)}
      >
        {visible.length === 0 ? (
          <p>Ближайших техработ нет.</p>
        ) : (
          <ul className="dsh-qa-maintenance__details">
            {visible.map((window) => (
              <li key={window.id}>
                <strong>
                  {window.startsAt <= now ? "Идут сейчас" : "Запланированы"}
                </strong>
                <div>{formatMaintenanceRange(window)}</div>
                <p>{window.reason}</p>
              </li>
            ))}
          </ul>
        )}
      </QaModal>
    </>
  );
}
