import { useRef, useState, type FormEvent } from "react";
import {
  QA_MAINTENANCE_REASON_LIMIT,
  type QaMaintenanceWindow,
} from "../../../types/maintenance.js";
import { QaModal } from "../../components/QaModal.js";
import {
  formatMaintenanceRange,
  maintenanceLocalInput,
  parseMaintenanceLocalInput,
  useMaintenanceClock,
} from "../../maintenance.js";
import { qaPromptRequestId } from "../../request-id.js";
import type { QaMaintenanceAdminApi, RemoteResult } from "../../types.js";
import {
  adminErrorMessage,
  Badge,
  Empty,
  ErrorLine,
  useAdminResource,
} from "../shared.js";

const NO_WINDOWS: readonly QaMaintenanceWindow[] = [];

function statusOf(window: QaMaintenanceWindow, now: number) {
  if (window.cancelledAt !== null) return "Отменены";
  if (window.endsAt <= now) return "Завершены";
  if (window.startsAt <= now) return "Идут сейчас";
  return "Запланированы";
}

function blankDraft() {
  return {
    id: qaPromptRequestId() as string,
    starts: "",
    ends: "",
    reason: "",
  };
}

export function AdminMaintenance(props: {
  readonly api: QaMaintenanceAdminApi;
  readonly token: string;
}) {
  const { api, token } = props;
  const schedule = useAdminResource(
    (signal) => api.list(token, signal),
    [api, token],
  );
  const windows = schedule.data ?? NO_WINDOWS;
  const now = useMaintenanceClock(windows);
  const [draft, setDraft] = useState(blankDraft);
  const [editing, setEditing] = useState<QaMaintenanceWindow>();
  const [cancelling, setCancelling] = useState<QaMaintenanceWindow>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const startField = useRef<HTMLInputElement>(null);

  function resetForm() {
    setEditing(undefined);
    setDraft(blankDraft());
  }

  function edit(window: QaMaintenanceWindow) {
    setEditing(window);
    setDraft({
      id: window.id,
      starts: maintenanceLocalInput(window.startsAt),
      ends: maintenanceLocalInput(window.endsAt),
      reason: window.reason,
    });
    setError(undefined);
    setNotice(undefined);
    startField.current?.focus();
  }

  async function mutate(
    operation: () => Promise<RemoteResult<boolean>>,
    onSuccess: () => void,
    message: string,
  ) {
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    try {
      const result = await operation();
      if (!result.ok) {
        setError(adminErrorMessage(result.error));
        if (String(result.error).includes("reason: maintenance-changed")) {
          void schedule.reload();
        }
        return;
      }
      onSuccess();
      setNotice(message);
      await schedule.reload();
    } catch (cause) {
      setError(adminErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const readDate = (value: string, original: number | undefined) =>
      original !== undefined && maintenanceLocalInput(original) === value
        ? original
        : parseMaintenanceLocalInput(value);
    const startsAt = readDate(draft.starts, editing?.startsAt);
    const endsAt = readDate(draft.ends, editing?.endsAt);
    const reason = draft.reason.trim();
    setNotice(undefined);
    if (!Number.isFinite(startsAt) || !Number.isFinite(endsAt)) {
      setError("Укажите дату и время начала и окончания работ.");
    } else if (startsAt >= endsAt || endsAt <= Date.now()) {
      setError("Окончание должно быть позже начала и текущего времени.");
    } else if (reason === "") {
      setError("Укажите причину техработ.");
    } else {
      void mutate(
        () =>
          api.save(token, draft.id, editing?.revision ?? null, {
            startsAt,
            endsAt,
            reason,
          }),
        resetForm,
        editing === undefined
          ? "Техработы запланированы."
          : "Расписание обновлено.",
      );
    }
  }

  return (
    <div className="dsh-qa-admin__page" data-testid="qa-admin-maintenance">
      <div className="dsh-qa-admin__title-row">
        <h1>Техработы</h1>
      </div>
      <form
        className="dsh-qa-admin__panel dsh-qa-maintenance-form"
        data-testid="qa-admin-maintenance-form"
        onSubmit={submit}
      >
        <h2>
          {editing === undefined
            ? "Запланировать техработы"
            : "Изменить техработы"}
        </h2>
        <fieldset disabled={busy}>
          <legend>
            Часовой пояс браузера ·{" "}
            {Intl.DateTimeFormat().resolvedOptions().timeZone}
          </legend>
          <label>
            Начало
            <input
              ref={startField}
              type="datetime-local"
              data-testid="qa-admin-maintenance-start"
              required
              value={draft.starts}
              onChange={(event) =>
                setDraft({ ...draft, starts: event.target.value })
              }
            />
          </label>
          <label>
            Окончание
            <input
              type="datetime-local"
              data-testid="qa-admin-maintenance-end"
              required
              value={draft.ends}
              onChange={(event) =>
                setDraft({ ...draft, ends: event.target.value })
              }
            />
          </label>
          <label>
            Причина для пользователей
            <textarea
              data-testid="qa-admin-maintenance-reason"
              required
              rows={3}
              maxLength={QA_MAINTENANCE_REASON_LIMIT}
              value={draft.reason}
              onChange={(event) =>
                setDraft({ ...draft, reason: event.target.value })
              }
            />
          </label>
        </fieldset>
        <ErrorLine message={cancelling === undefined ? error : undefined} />
        <div className="dsh-qa-maintenance-actions">
          <button
            className="dsh-qa-admin__primary"
            type="submit"
            data-testid="qa-admin-maintenance-save"
            disabled={busy}
          >
            {editing === undefined ? "Запланировать" : "Сохранить изменения"}
          </button>
          {editing === undefined ? null : (
            <button
              type="button"
              data-testid="qa-admin-maintenance-discard-edit"
              disabled={busy}
              onClick={() => {
                resetForm();
                setError(undefined);
              }}
            >
              Отмена редактирования
            </button>
          )}
        </div>
        {notice === undefined ? null : (
          <p className="dsh-qa-admin__notice" role="status">
            {notice}
          </p>
        )}
      </form>
      <section className="dsh-qa-admin__panel" aria-label="Расписание техработ">
        <div className="dsh-qa-admin__panel-head">
          <h2>Расписание</h2>
          <button
            type="button"
            data-testid="qa-admin-maintenance-refresh"
            disabled={schedule.loading || busy}
            onClick={() => void schedule.reload()}
          >
            Обновить
          </button>
        </div>
        <ErrorLine
          message={
            schedule.error === undefined
              ? undefined
              : adminErrorMessage(schedule.error)
          }
        />
        {windows.length > 0 ? (
          <div
            className="dsh-qa-maintenance-table"
            data-testid="qa-admin-maintenance-table"
            role="region"
            aria-label="Таблица техработ"
            tabIndex={0}
          >
            <table className="dsh-qa-admin__table">
              <thead>
                <tr>
                  <th scope="col">Окно</th>
                  <th scope="col">Причина</th>
                  <th scope="col">Статус</th>
                  <th scope="col">Действия</th>
                </tr>
              </thead>
              <tbody>
                {windows.map((window) => {
                  const status = statusOf(window, now);
                  return (
                    <tr key={window.id} data-testid="qa-admin-maintenance-row">
                      <td>{formatMaintenanceRange(window)}</td>
                      <td className="dsh-qa-maintenance-reason">
                        {window.reason}
                      </td>
                      <td>
                        <Badge
                          tone={
                            status === "Идут сейчас" ? "warning" : "neutral"
                          }
                        >
                          {status}
                        </Badge>
                      </td>
                      <td>
                        {window.cancelledAt === null && window.endsAt > now ? (
                          <div className="dsh-qa-maintenance-actions">
                            <button
                              type="button"
                              data-testid="qa-admin-maintenance-edit"
                              disabled={busy}
                              onClick={() => edit(window)}
                            >
                              Изменить
                            </button>
                            <button
                              type="button"
                              data-testid="qa-admin-maintenance-cancel"
                              disabled={busy}
                              onClick={() => {
                                setError(undefined);
                                setCancelling(window);
                              }}
                            >
                              Отменить
                            </button>
                          </div>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : schedule.loading ? (
          <p role="status">Загружаю расписание…</p>
        ) : schedule.data === undefined ? null : (
          <Empty>Техработ пока нет.</Empty>
        )}
      </section>
      {cancelling === undefined ? null : (
        <QaModal
          open
          title="Отменить техработы?"
          closeLabel="Закрыть подтверждение отмены"
          onClose={() => {
            if (!busy) {
              setCancelling(undefined);
              setError(undefined);
            }
          }}
          footer={
            <button
              type="button"
              data-testid="qa-admin-maintenance-cancel-confirm"
              disabled={busy}
              onClick={() =>
                void mutate(
                  () => api.cancel(token, cancelling.id, cancelling.revision),
                  () => {
                    if (editing?.id === cancelling.id) resetForm();
                    setCancelling(undefined);
                  },
                  "Техработы отменены.",
                )
              }
            >
              Отменить техработы
            </button>
          }
        >
          <p>{formatMaintenanceRange(cancelling)}</p>
          <p className="dsh-qa-maintenance-reason">{cancelling.reason}</p>
          <ErrorLine message={error} />
        </QaModal>
      )}
    </div>
  );
}
