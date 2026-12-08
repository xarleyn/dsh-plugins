import { useState } from "react";
import type {
  QaConversationDetail,
  QaConversationReviewInput,
  QaQualityIssueType,
  QaQualitySeverity,
  QaRemediationTarget,
  QaReviewQueueRow,
} from "../../../types.js";
import type { QaAdminApi } from "../../types.js";
import {
  ISSUE_GROUPS,
  ISSUE_LABELS,
  REVIEW_PRIORITY_LABELS,
  REVIEW_REASON_LABELS,
  SEVERITY_LABELS,
  TARGET_LABELS,
  formatStamp,
} from "../copy.js";
import {
  Badge,
  FilterField,
  Pager,
  adminErrorMessage,
  useAdminResource,
  useRequestSlot,
} from "../shared.js";

/**
 * The review form and its queue.
 *
 * A verdict here is the reviewer's own judgement, deliberately kept apart from
 * the user's thumbs: the reviewer answers "does this match our quality bar",
 * the user answered "was this useful to me". Both are stored against the exact
 * message, and neither rewrites the other.
 */

const PAGE_SIZE = 20;

export function AdminReviewQueue(props: {
  readonly api: QaAdminApi;
  readonly token: string;
  readonly onOpenConversation: (
    conversationId: string,
    messageId?: string,
  ) => void;
}) {
  const [rows, setRows] = useState<readonly QaReviewQueueRow[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [total, setTotal] = useState(0);
  const request = useRequestSlot();

  const load = async (next: string | null, append: boolean) => {
    const controller = request.start();
    const result = await props.api.reviewQueue(
      props.token,
      next,
      PAGE_SIZE,
      controller.signal,
    );
    // The reviewer opened another page (or left this one) while this answer was
    // still coming: showing it would overwrite the page they are on.
    if (controller.signal.aborted || !result.ok) return;
    setTotal(result.value.total);
    setCursor(result.value.nextCursor);
    setRows((current) =>
      append ? [...current, ...result.value.items] : result.value.items,
    );
  };

  const resource = useAdminResource(
    (signal) => props.api.reviewQueue(props.token, null, PAGE_SIZE, signal),
    [props.api, props.token],
  );
  const items = resource.data?.items ?? rows;

  return (
    <section
      className="dsh-qa-admin__page"
      data-testid="qa-admin-review-queue"
      aria-label="Очередь разбора"
    >
      <div className="dsh-qa-admin__title-row">
        <div>
          <h1>Очередь разбора</h1>
          <p>
            Разговоры, требующие внимания: негативные оценки, ручные запросы и
            сбои инструментов. Разобранный пункт уходит из очереди.
          </p>
        </div>
      </div>
      {resource.error === undefined ? null : (
        <p
          className="dsh-qa-admin__error"
          data-testid="qa-admin-review-queue-error"
          role="alert"
        >
          {adminErrorMessage(resource.error)}
        </p>
      )}
      {items.length === 0 ? (
        <p
          className="dsh-qa-admin__empty"
          data-testid="qa-admin-review-queue-empty"
        >
          {resource.loading ? "Загружаю…" : "Очередь пуста."}
        </p>
      ) : (
        <ul
          className="dsh-qa-admin__queue"
          data-testid="qa-admin-review-queue-list"
        >
          {items.map((row, index) => (
            <li
              key={`${row.conversationId}:${row.messageId ?? ""}:${index}`}
              data-testid="qa-admin-review-queue-item"
              className={`dsh-qa-admin__queue-item dsh-qa-admin__queue-item--${row.priority}`}
            >
              <div className="dsh-qa-admin__queue-head">
                <span
                  className="dsh-qa-admin__queue-priority"
                  data-testid="qa-admin-review-queue-priority"
                >
                  {REVIEW_PRIORITY_LABELS[row.priority]}
                </span>
                <span data-testid="qa-admin-review-queue-reason">
                  {REVIEW_REASON_LABELS[row.reason]}
                </span>
                <Badge
                  tone={row.status === "reviewed" ? "positive" : "neutral"}
                  testId="qa-admin-review-queue-status"
                >
                  {row.status === "reviewed"
                    ? "Разобрано"
                    : row.status === "needs_followup"
                      ? "Нужно вернуться"
                      : "Не разобрано"}
                </Badge>
                <time title={row.raisedAt}>{formatStamp(row.raisedAt)}</time>
              </div>
              <button
                type="button"
                data-testid="qa-admin-review-queue-open"
                onClick={() =>
                  props.onOpenConversation(row.conversationId, row.messageId)
                }
              >
                {row.title ?? row.conversationId}
              </button>
              <span
                className="dsh-qa-admin__queue-owner"
                data-testid="qa-admin-review-queue-owner"
              >
                {row.displayName}
                {row.subroleId === "" ? "" : ` · ${row.subroleId}`}
              </span>
              {row.issueSummary === undefined ? null : (
                <p
                  className="dsh-qa-admin__queue-issues"
                  data-testid="qa-admin-review-queue-issues"
                >
                  {row.issueSummary
                    .map((issue) => ISSUE_LABELS[issue])
                    .join(", ")}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
      <Pager
        total={resource.data?.total ?? total}
        shown={items.length}
        hasMore={(resource.data?.nextCursor ?? cursor) !== null}
        loading={resource.loading}
        onMore={() => void load(resource.data?.nextCursor ?? cursor, true)}
        onReset={() => void resource.reload()}
      />
    </section>
  );
}

const SEVERITIES: readonly QaQualitySeverity[] = ["minor", "major", "critical"];

export function ReviewPanel(props: {
  readonly api: QaAdminApi;
  readonly token: string;
  readonly detail: QaConversationDetail;
  readonly messageId?: string | undefined;
  readonly reviewerId?: string | undefined;
  readonly canReview: boolean;
  readonly onSaved: () => void;
}) {
  const { messageId } = props;
  const targetAvailable =
    messageId === undefined ||
    props.detail.messages.some(
      (item) => item.id === messageId && item.role === "assistant",
    );
  const current = props.detail.reviews.find(
    (review) =>
      review.reviewerId === props.reviewerId && review.messageId === messageId,
  );
  const [status, setStatus] = useState<"reviewed" | "needs_followup">(
    current?.status ?? "reviewed",
  );
  const [issues, setIssues] = useState<readonly QaQualityIssueType[]>(
    current?.issues ?? [],
  );
  const [severity, setSeverity] = useState<QaQualitySeverity>(
    current?.severity ?? "minor",
  );
  const [notes, setNotes] = useState(current?.notes ?? "");
  const [target, setTarget] = useState<QaRemediationTarget | "">(
    current?.target ?? "",
  );
  const [suggestedAction, setSuggestedAction] = useState(
    current?.suggestedAction ?? "",
  );
  const [followUpUrl, setFollowUpUrl] = useState(current?.followUpUrl ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [queued, setQueued] = useState(false);

  const toggleIssue = (issue: QaQualityIssueType): void => {
    setIssues((current) =>
      current.includes(issue)
        ? current.filter((value) => value !== issue)
        : [...current, issue],
    );
  };

  const save = async (): Promise<void> => {
    setBusy(true);
    const input: QaConversationReviewInput = {
      conversationId: props.detail.conversationId,
      ...(messageId === undefined ? {} : { messageId }),
      status,
      issues,
      severity,
      ...(notes.trim() === "" ? {} : { notes: notes.trim() }),
      ...(target === "" ? {} : { target }),
      ...(suggestedAction.trim() === ""
        ? {}
        : { suggestedAction: suggestedAction.trim() }),
      ...(current === undefined && followUpUrl.trim() === ""
        ? {}
        : { followUpUrl }),
    };
    const result = await props.api.saveReview(props.token, input);
    setBusy(false);
    if (!result.ok) {
      setError(adminErrorMessage(result.error));
      return;
    }
    setError(undefined);
    props.onSaved();
  };

  const queueIt = async (): Promise<void> => {
    setBusy(true);
    const result = await props.api.queueConversation(
      props.token,
      props.detail.conversationId,
      messageId ?? null,
    );
    setBusy(false);
    if (!result.ok) {
      setError(adminErrorMessage(result.error));
      return;
    }
    setQueued(true);
    props.onSaved();
  };

  return (
    <aside
      className="dsh-qa-admin__review"
      data-testid="qa-admin-review-panel"
      aria-label={
        messageId === undefined ? "Разбор разговора" : "Разбор ответа"
      }
    >
      <h2>Разбор</h2>
      <p data-testid="qa-admin-review-scope">
        {messageId === undefined ? "Весь разговор" : `Ответ №${messageId}`}
      </p>
      {targetAvailable ? null : (
        <p role="status">Ответ недоступен для разбора.</p>
      )}
      {error === undefined ? null : (
        <p
          className="dsh-qa-admin__error"
          data-testid="qa-admin-review-error"
          role="alert"
        >
          {error}
        </p>
      )}
      {props.detail.reviews.length === 0 ? null : (
        <ul
          className="dsh-qa-admin__reviews"
          data-testid="qa-admin-review-history"
        >
          {props.detail.reviews.map((review) => (
            <li key={review.id} data-testid="qa-admin-review-history-item">
              <div>
                <Badge
                  tone={review.status === "reviewed" ? "positive" : "negative"}
                  testId="qa-admin-review-history-status"
                >
                  {review.status === "reviewed"
                    ? "Разобрано"
                    : "Нужно вернуться"}
                </Badge>
                <span data-testid="qa-admin-review-history-severity">
                  {SEVERITY_LABELS[review.severity]}
                </span>
                <span>
                  {review.messageId === undefined
                    ? "Весь разговор"
                    : `Ответ №${review.messageId}`}
                </span>
                <time title={review.createdAt}>
                  {formatStamp(review.createdAt)}
                </time>
              </div>
              {review.issues.length === 0 ? null : (
                <p data-testid="qa-admin-review-history-issues">
                  {review.issues.map((issue) => ISSUE_LABELS[issue]).join(", ")}
                </p>
              )}
              {review.notes === undefined ? null : (
                <p data-testid="qa-admin-review-history-notes">
                  {review.notes}
                </p>
              )}
              {review.target === undefined ? null : (
                <p data-testid="qa-admin-review-history-target">
                  {TARGET_LABELS[review.target]}
                </p>
              )}
              {review.suggestedAction === undefined ? null : (
                <p data-testid="qa-admin-review-history-action">
                  {review.suggestedAction}
                </p>
              )}
              {review.followUpUrl === undefined ? null : (
                <a
                  data-testid="qa-admin-review-history-follow-up"
                  href={review.followUpUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  Открыть задачу или материал
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
      {props.canReview && targetAvailable ? (
        <>
          <FilterField label="Статус" testId="qa-admin-review-field-status">
            <select
              data-testid="qa-admin-review-status"
              value={status}
              onChange={(event) =>
                setStatus(
                  event.currentTarget.value as "reviewed" | "needs_followup",
                )
              }
            >
              <option value="reviewed">Разобрано</option>
              <option value="needs_followup">Нужно вернуться</option>
            </select>
          </FilterField>
          <fieldset
            className="dsh-qa-admin__issues"
            data-testid="qa-admin-review-issues"
          >
            <legend>Проблемы</legend>
            {ISSUE_GROUPS.map((group) => (
              <div key={group.title} data-testid="qa-admin-review-issue-group">
                <h4>{group.title}</h4>
                {group.issues.map((issue) => (
                  <label key={issue} data-testid="qa-admin-review-issue">
                    <input
                      type="checkbox"
                      data-testid={`qa-admin-review-issue-${issue.replace(/[._]/gu, "-")}`}
                      checked={issues.includes(issue)}
                      onChange={() => toggleIssue(issue)}
                    />
                    {ISSUE_LABELS[issue]}
                  </label>
                ))}
              </div>
            ))}
          </fieldset>
          <FilterField label="Важность" testId="qa-admin-review-field-severity">
            <select
              data-testid="qa-admin-review-severity"
              value={severity}
              onChange={(event) =>
                setSeverity(event.currentTarget.value as QaQualitySeverity)
              }
            >
              {SEVERITIES.map((value) => (
                <option key={value} value={value}>
                  {SEVERITY_LABELS[value]}
                </option>
              ))}
            </select>
          </FilterField>
          <FilterField
            label="Куда направить исправление"
            testId="qa-admin-review-field-target"
          >
            <select
              data-testid="qa-admin-review-target"
              value={target}
              onChange={(event) =>
                setTarget(event.currentTarget.value as QaRemediationTarget | "")
              }
            >
              <option value="">Не указано</option>
              {(Object.keys(TARGET_LABELS) as QaRemediationTarget[]).map(
                (value) => (
                  <option key={value} value={value}>
                    {TARGET_LABELS[value]}
                  </option>
                ),
              )}
            </select>
          </FilterField>
          <FilterField
            label="Что сделать"
            testId="qa-admin-review-field-action"
          >
            <input
              type="text"
              data-testid="qa-admin-review-action"
              value={suggestedAction}
              onChange={(event) =>
                setSuggestedAction(event.currentTarget.value)
              }
              placeholder="Например: добавить регламент в базу знаний"
            />
          </FilterField>
          <FilterField
            label="Ссылка на задачу или материал"
            testId="qa-admin-review-field-follow-up"
          >
            <input
              type="url"
              data-testid="qa-admin-review-follow-up"
              maxLength={2048}
              value={followUpUrl}
              onChange={(event) => setFollowUpUrl(event.currentTarget.value)}
            />
          </FilterField>
          <FilterField label="Заметки" testId="qa-admin-review-field-notes">
            <textarea
              data-testid="qa-admin-review-notes"
              value={notes}
              rows={4}
              onChange={(event) => setNotes(event.currentTarget.value)}
            />
          </FilterField>
          <div
            className="dsh-qa-admin__actions"
            data-testid="qa-admin-review-actions"
          >
            <button
              type="button"
              data-testid="qa-admin-review-save"
              className="dsh-qa-admin__primary"
              disabled={busy}
              onClick={() => void save()}
            >
              Сохранить разбор
            </button>
            <button
              type="button"
              data-testid="qa-admin-review-queue-add"
              disabled={busy || queued}
              onClick={() => void queueIt()}
            >
              {queued ? "В очереди" : "Отправить на разбор"}
            </button>
          </div>
        </>
      ) : (
        <p className="dsh-qa-admin__empty" data-testid="qa-admin-review-locked">
          Классифицировать разговоры может только ревьюер или администратор.
        </p>
      )}
    </aside>
  );
}
