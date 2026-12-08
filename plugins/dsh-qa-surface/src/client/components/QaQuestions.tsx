import { memo, useState } from "react";
import { useQuestionSounds } from "../notifications/question-sound.js";
import type {
  QaPendingQuestion,
  QaPendingQuestionItem,
  QaQuestionAnswerItem,
} from "../../types.js";

export interface QaQuestionsProps {
  readonly questions: readonly QaPendingQuestion[];
  readonly onAnswer: (
    requestId: string,
    answers: readonly QaQuestionAnswerItem[],
  ) => Promise<void>;
  readonly onCancel: (requestId: string) => Promise<void>;
  /**
   * Stop the turn the questions belong to. The form takes the composer's
   * place, so the run's own stop action moves here: an operator who does not
   * want to answer must still be able to end the turn instead.
   */
  readonly onStop?: () => Promise<void>;
  readonly canStop?: boolean;
}

/** What the operator has entered for one question so far. */
interface Draft {
  readonly selected: readonly string[];
  readonly custom: string;
  /** Explicitly skipped: the model is told the question was passed over. */
  readonly skipped: boolean;
}

const NO_DRAFT: Draft = { selected: [], custom: "", skipped: false };

const isAnswered = (draft: Draft): boolean =>
  draft.skipped || draft.selected.length > 0 || draft.custom.trim() !== "";

/** A model may emit junk like "?" as a description; only render text that carries a letter or digit. */
const isMeaningful = (value: string | null): value is string =>
  value !== null && /[\p{L}\p{N}]/u.test(value);

/**
 * Encode one question's draft the way the harness decodes it (its
 * user-questions README): a skipped question carries no selection, free text
 * overrides the choice in a single-select, and accompanies it in a
 * multi-select.
 */
function encodeAnswer(
  question: QaPendingQuestionItem,
  draft: Draft,
): QaQuestionAnswerItem {
  if (draft.skipped) return { id: question.id, selected: [] };
  const custom = draft.custom.trim();
  if (question.multiSelect) {
    return {
      id: question.id,
      selected: [...draft.selected],
      ...(custom === "" ? {} : { custom }),
    };
  }
  if (custom !== "") return { id: question.id, selected: [], custom };
  return { id: question.id, selected: [...draft.selected] };
}

/**
 * One parked `ask_user_question` request: the operator's answers, a question at
 * a time, with a pager when the model asked more than one thing at once.
 */
function QaQuestionForm({
  request,
  onAnswer,
  onCancel,
}: {
  readonly request: QaPendingQuestion;
  readonly onAnswer: QaQuestionsProps["onAnswer"];
  readonly onCancel: QaQuestionsProps["onCancel"];
}) {
  const [index, setIndex] = useState(0);
  const [drafts, setDrafts] = useState<Readonly<Record<string, Draft>>>({});
  const [busy, setBusy] = useState<"answer" | "cancel" | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const questions = request.questions;
  const deadline =
    request.expiresAt !== null && Number.isFinite(request.expiresAt)
      ? new Date(request.expiresAt)
      : null;
  const question = questions[Math.min(index, questions.length - 1)];
  if (question === undefined) return null;
  const draft = drafts[question.id] ?? NO_DRAFT;
  const last = index === questions.length - 1;
  const complete = questions.every((item) =>
    isAnswered(drafts[item.id] ?? NO_DRAFT),
  );
  const edit = (next: Draft) => {
    setDrafts((current) => ({ ...current, [question.id]: next }));
  };
  const advance = () => {
    setIndex((current) => Math.min(current + 1, questions.length - 1));
  };
  const select = (label: string) => {
    if (question.multiSelect) {
      const selected = draft.selected.includes(label)
        ? draft.selected.filter((item) => item !== label)
        : [...draft.selected, label];
      edit({ ...draft, selected });
      return;
    }
    edit({ ...draft, selected: [label] });
    if (!last) advance();
  };
  const skip = () => {
    edit({ ...draft, selected: [], custom: "", skipped: true });
    if (!last) advance();
  };
  const submit = () => {
    setBusy("answer");
    setFailure(null);
    void onAnswer(
      request.id,
      questions.map((item) => encodeAnswer(item, drafts[item.id] ?? NO_DRAFT)),
    )
      .catch(() => setFailure("Не удалось отправить ответ."))
      .finally(() => setBusy(null));
  };
  const cancel = () => {
    setBusy("cancel");
    setFailure(null);
    void onCancel(request.id)
      .catch(() => setFailure("Не удалось закрыть вопрос."))
      .finally(() => setBusy(null));
  };
  return (
    <section
      className="dsh-qa-question"
      data-testid="qa-question"
      aria-live="polite"
    >
      <p className="dsh-qa-question__strip">
        <span className="dsh-qa-question__dot" aria-hidden="true" />
        <span data-testid="qa-question-state">Требуется ответ</span>
        {deadline && (
          <time dateTime={deadline.toISOString()}>
            Ответить до{" "}
            {deadline.toLocaleString("ru-RU", {
              day: "numeric",
              month: "short",
              hour: "2-digit",
              minute: "2-digit",
            })}
          </time>
        )}
        {questions.length > 1 ? (
          <span
            className="dsh-qa-question__count"
            data-testid="qa-question-count"
          >
            вопрос {index + 1} из {questions.length}
          </span>
        ) : null}
      </p>
      {question.header === null ? null : (
        <p className="dsh-qa-question__header">{question.header}</p>
      )}
      <fieldset
        className="dsh-qa-question__fieldset"
        data-testid="qa-question-fieldset"
        disabled={busy !== null}
      >
        <legend
          className="dsh-qa-question__text"
          data-testid="qa-question-text"
        >
          {question.question}
        </legend>
        {isMeaningful(question.detail) ? (
          <p
            className="dsh-qa-question__detail"
            data-testid="qa-question-detail"
          >
            {question.detail}
          </p>
        ) : null}
        {question.options.length === 0 ? null : (
          <div
            className="dsh-qa-question__options"
            data-testid="qa-question-options"
            role={question.multiSelect ? "group" : "radiogroup"}
            aria-label={question.question}
          >
            {question.options.map((option) => {
              const checked = draft.selected.includes(option.label);
              return (
                <label
                  key={option.label}
                  className="dsh-qa-question__option"
                  data-testid="qa-question-option"
                  data-checked={checked ? "true" : "false"}
                >
                  <input
                    type={question.multiSelect ? "checkbox" : "radio"}
                    data-testid="qa-question-option-input"
                    name={`qa-question-${request.id}-${question.id}`}
                    checked={checked}
                    onChange={() => select(option.label)}
                  />
                  <span className="dsh-qa-question__option-text">
                    <span className="dsh-qa-question__option-label">
                      {option.label}
                    </span>
                    {isMeaningful(option.description) ? (
                      <span
                        className="dsh-qa-question__option-description"
                        data-testid="qa-question-option-description"
                      >
                        {option.description}
                      </span>
                    ) : null}
                  </span>
                </label>
              );
            })}
          </div>
        )}
        <label className="dsh-qa-question__custom">
          <span>Свой ответ</span>
          <textarea
            data-testid="qa-question-custom"
            rows={2}
            value={draft.custom}
            placeholder="Напечатайте ответ…"
            onChange={(event) =>
              edit({ ...draft, custom: event.target.value, skipped: false })
            }
          />
        </label>
      </fieldset>
      {failure === null ? null : (
        <p
          className="dsh-qa-question__error"
          data-testid="qa-question-error"
          role="alert"
        >
          {failure}
        </p>
      )}
      <div className="dsh-qa-question__actions">
        <button
          type="button"
          className="dsh-qa-question__button"
          data-testid="qa-question-cancel"
          disabled={busy !== null}
          onClick={cancel}
        >
          Отмена
        </button>
        <button
          type="button"
          className="dsh-qa-question__button"
          data-testid="qa-question-skip"
          disabled={busy !== null || draft.skipped}
          onClick={skip}
        >
          Пропустить
        </button>
        {index > 0 ? (
          <button
            type="button"
            className="dsh-qa-question__button"
            data-testid="qa-question-back"
            disabled={busy !== null}
            onClick={() => setIndex((current) => Math.max(current - 1, 0))}
          >
            Назад
          </button>
        ) : null}
        {last ? (
          <button
            type="button"
            className="dsh-qa-question__button dsh-qa-question__button--primary"
            data-testid="qa-question-submit"
            disabled={busy !== null || !complete}
            onClick={submit}
          >
            Отправить
          </button>
        ) : (
          <button
            type="button"
            className="dsh-qa-question__button dsh-qa-question__button--primary"
            data-testid="qa-question-next"
            disabled={busy !== null || !isAnswered(draft)}
            onClick={advance}
          >
            Далее
          </button>
        )}
      </div>
    </section>
  );
}

/**
 * The questions a running turn waits on. Answers are the operator's own: the
 * form refuses to submit a question left blank, and a question explicitly
 * skipped is reported as skipped rather than answered by guesswork.
 */
export const QaQuestions = memo(function QaQuestions(props: QaQuestionsProps) {
  useQuestionSounds(props.questions);
  if (props.questions.length === 0) return null;
  return (
    <div
      className="dsh-qa-questions"
      data-testid="qa-questions"
      aria-label="Вопросы помощника"
    >
      {props.onStop === undefined ? null : (
        <div className="dsh-qa-questions__bar">
          <span className="dsh-qa-questions__note">
            Ход ждёт ответа на вопрос
          </span>
          <button
            type="button"
            className="dsh-qa-question__button dsh-qa-question__button--stop"
            data-testid="qa-questions-stop"
            disabled={props.canStop !== true}
            onClick={() => void props.onStop?.()}
          >
            <svg viewBox="0 0 18 18" aria-hidden="true">
              <rect x="5.25" y="5.25" width="7.5" height="7.5" rx="1.5" />
            </svg>
            Остановить
          </button>
        </div>
      )}
      {props.questions.map((request) => (
        <QaQuestionForm
          key={request.id}
          request={request}
          onAnswer={props.onAnswer}
          onCancel={props.onCancel}
        />
      ))}
    </div>
  );
});
