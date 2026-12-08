import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  QA_SKILL_DESCRIPTION_MAX,
  QA_SKILL_WHEN_TO_USE_MAX,
} from "../../personal-skills/skill-format.js";
import { QaModal } from "../components/QaModal.js";
import type {
  QaSkillDiagnostic,
  QaSkillDocument,
  QaSkillDraftInput,
  QaSkillToolDescriptor,
} from "../../types.js";
import {
  SKILLS_BEHAVIOUR_HINT,
  SKILLS_DESCRIPTION_HINT,
  SKILLS_NAME_HINT,
  SKILLS_TOOLS_HINT,
  diagnosticMessage,
} from "./copy.js";
import {
  draftFromDocument,
  draftHasContent,
  draftIsDirty,
  draftIsSavable,
  draftDiagnostics,
  draftInput,
  emptyDraft,
  mergeDiagnostics,
  withToolRemoved,
  type QaSkillDraft,
} from "./draft.js";
import {
  QaSettingsButton,
  QaSettingsField,
  QaSettingsNotice,
  QaSettingsSection,
  QaSettingsToggle,
} from "./fields.js";
import { QaSkillToolPicker } from "./SkillToolPicker.js";

const FORM_ID = "dsh-qa-settings-skill-form";

/** What the Host last answered about the draft being edited. */
export interface QaSkillValidationState {
  /** The file a save would write, as the Host's serializer renders it. */
  readonly preview: string;
  readonly diagnostics: readonly QaSkillDiagnostic[];
  /** True while a newer draft is on its way to the Host. */
  readonly pending: boolean;
}

export interface QaSkillEditorProps {
  /** `create` starts from an empty draft; `edit` from the loaded document. */
  readonly mode: "create" | "edit";
  /** Absent while a fresh skill is being created. */
  readonly document: QaSkillDocument | null;
  /** The Host's answer for the current draft. */
  readonly validation: QaSkillValidationState;
  /** Report the draft so the page can ask the Host about it. */
  readonly onDraftChange: (input: QaSkillDraftInput) => void;
  readonly tools: readonly QaSkillToolDescriptor[];
  readonly toolsError: string | null;
  readonly saving: boolean;
  readonly error: string | null;
  /** True once a save was refused because the file changed elsewhere. */
  readonly conflict: boolean;
  readonly onBack: () => void;
  readonly onSave: (input: QaSkillDraftInput) => void;
  readonly onDelete: () => void;
  /** Re-read the stored skill after a conflict; absent on create. */
  readonly onReload: () => void;
}

/**
 * One skill's editor. It never wraps itself in a nested modal — the settings
 * dialog's own content area is the page.
 *
 * Two validators run: this component checks the rules it can check instantly,
 * and the Host answers with the authoritative set plus the exact file a save
 * would write. Both are shown, and a save is only offered when neither has an
 * error — the Host still refuses on write, because a stale answer is always
 * possible between a keystroke and a round trip.
 */
export function QaSkillEditor(props: QaSkillEditorProps) {
  const { document } = props;
  const [draft, setDraft] = useState<QaSkillDraft>(() =>
    document === null ? emptyDraft() : draftFromDocument(document),
  );
  const [pickerOpen, setPickerOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [confirmPartial, setConfirmPartial] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  // Re-seed whenever the stored skill changes: a reload after a conflict, or a
  // save whose canonical form differs from the draft.
  useEffect(() => {
    setDraft(document === null ? emptyDraft() : draftFromDocument(document));
    setConfirmDiscard(false);
    setConfirmPartial(false);
  }, [document]);
  const extraFrontmatter = document?.extraFrontmatter ?? {};
  // The Host read only the head of an oversized file: saving would erase the
  // rest, so the button asks first and the Host still refuses an unconfirmed
  // write.
  const partial = document?.truncated === true;
  const storedDiagnostics = useMemo(
    () => document?.diagnostics ?? [],
    [document],
  );
  const availableTools = useMemo(
    () => props.tools.filter((tool) => tool.available).map((tool) => tool.name),
    [props.tools],
  );
  const availableSet = useMemo(() => new Set(availableTools), [availableTools]);
  // An empty inventory means the catalog could not be read, not that the
  // session can reach nothing: only a loaded catalog may call a tool missing.
  const catalogKnown = props.tools.length > 0;
  const diagnostics = useMemo(
    () => draftDiagnostics(draft, { availableTools }),
    [draft, availableTools],
  );
  // The Host's set is the authority, but it describes a slightly older draft:
  // while a newer one is in flight its errors are held back so a just-fixed
  // problem cannot keep the button disabled.
  const blocking = mergeDiagnostics(
    diagnostics,
    props.validation.pending ? [] : props.validation.diagnostics,
  ).filter((entry) => entry.severity === "error");
  const onDraftChange = props.onDraftChange;
  useEffect(() => {
    onDraftChange(draftInput(draft, document?.revision ?? null));
  }, [draft, document, onDraftChange]);
  const changed =
    document === null ? draftHasContent(draft) : draftIsDirty(draft, document);
  const update = (patch: Partial<QaSkillDraft>) =>
    setDraft((current) => ({ ...current, ...patch }));
  const back = () => {
    if (changed && !confirmDiscard) {
      setConfirmDiscard(true);
      return;
    }
    props.onBack();
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (props.saving || blocking.length > 0 || !draftIsSavable(draft)) return;
    if (partial && !confirmPartial) {
      setConfirmPartial(true);
      return;
    }
    props.onSave(
      draftInput(draft, document?.revision ?? null, {
        confirmPartialOverwrite: partial,
      }),
    );
  };
  const removeTool = (name: string) =>
    update({ allowedTools: withToolRemoved(draft.allowedTools, name) });
  return (
    <form
      id={FORM_ID}
      className="dsh-qa-settings__page"
      data-testid="qa-settings-skill-editor"
      onSubmit={submit}
    >
      <div className="dsh-qa-settings__page-head">
        <button
          type="button"
          className="dsh-qa-settings__back"
          data-testid="qa-settings-skill-back"
          onClick={back}
        >
          ← Навыки
        </button>
        <div className="dsh-qa-settings__head-actions">
          {props.mode === "edit" ? (
            <QaSettingsButton
              testId="qa-settings-skill-delete"
              label="Удалить"
              tone="danger"
              onClick={() => setConfirmDelete(true)}
            />
          ) : null}
          <QaSettingsButton
            testId="qa-settings-skill-save"
            type="submit"
            tone="primary"
            label={
              props.saving
                ? "Сохранение…"
                : partial && confirmPartial
                  ? "Стереть непрочитанное и сохранить"
                  : "Сохранить"
            }
            disabled={
              props.saving || blocking.length > 0 || !draftIsSavable(draft)
            }
          />
        </div>
      </div>
      {partial && confirmPartial ? (
        <QaSettingsNotice tone="warn" testId="qa-settings-skill-partial">
          Файл больше предела чтения: редактор видит только его начало и
          сохранит только его.{" "}
          <button
            type="button"
            className="dsh-qa-settings__link"
            data-testid="qa-settings-skill-partial-cancel"
            onClick={() => setConfirmPartial(false)}
          >
            Отменить
          </button>
        </QaSettingsNotice>
      ) : null}
      {confirmDiscard ? (
        <QaSettingsNotice tone="warn" testId="qa-settings-skill-discard">
          Есть несохранённые изменения.{" "}
          <button
            type="button"
            className="dsh-qa-settings__link"
            data-testid="qa-settings-skill-discard-leave"
            onClick={props.onBack}
          >
            Выйти без сохранения
          </button>{" "}
          <button
            type="button"
            className="dsh-qa-settings__link"
            data-testid="qa-settings-skill-discard-stay"
            onClick={() => setConfirmDiscard(false)}
          >
            Остаться
          </button>
        </QaSettingsNotice>
      ) : null}
      {props.error === null ? null : (
        <QaSettingsNotice tone="error" testId="qa-settings-skill-error">
          {props.error}
          {props.conflict ? (
            <>
              {" "}
              <button
                type="button"
                className="dsh-qa-settings__link"
                data-testid="qa-settings-skill-reload"
                onClick={props.onReload}
              >
                Перезагрузить текущую версию
              </button>
            </>
          ) : null}
        </QaSettingsNotice>
      )}
      <QaSettingsField
        testId="qa-settings-skill-name"
        label="Название"
        hint={SKILLS_NAME_HINT}
      >
        <input
          data-testid="qa-settings-skill-name-input"
          value={draft.name}
          placeholder="jira-investigation"
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => update({ name: event.currentTarget.value })}
        />
      </QaSettingsField>
      <QaSettingsField
        testId="qa-settings-skill-description"
        label="Описание"
        hint={SKILLS_DESCRIPTION_HINT}
      >
        <textarea
          data-testid="qa-settings-skill-description-input"
          rows={3}
          value={draft.description}
          maxLength={QA_SKILL_DESCRIPTION_MAX}
          onChange={(event) =>
            update({ description: event.currentTarget.value })
          }
        />
      </QaSettingsField>
      <QaSettingsField
        testId="qa-settings-skill-when-to-use"
        label="Когда использовать"
        hint="Необязательно: подсказка ассистенту, в каких ситуациях навык уместен."
      >
        <textarea
          data-testid="qa-settings-skill-when-to-use-input"
          rows={2}
          value={draft.whenToUse}
          maxLength={QA_SKILL_WHEN_TO_USE_MAX}
          onChange={(event) => update({ whenToUse: event.currentTarget.value })}
        />
      </QaSettingsField>
      <QaSettingsSection testId="qa-settings-skill-behaviour" title="Поведение">
        <QaSettingsToggle
          testId="qa-settings-skill-model-invocable"
          label="Агент может использовать навык автоматически"
          hint={SKILLS_BEHAVIOUR_HINT}
          checked={draft.modelInvocable}
          onChange={(checked) => update({ modelInvocable: checked })}
        />
        <QaSettingsToggle
          testId="qa-settings-skill-user-invocable"
          label={`Доступен как /${draft.name.trim() === "" ? "имя" : draft.name.trim()}`}
          hint="Если выключено, навык видит только ассистент."
          checked={draft.userInvocable}
          onChange={(checked) => update({ userInvocable: checked })}
        />
      </QaSettingsSection>
      <QaSettingsSection
        testId="qa-settings-skill-tools"
        title="Инструменты"
        aside={
          <span
            className="dsh-qa-settings__section-aside"
            data-testid="qa-settings-skill-tools-count"
          >
            {draft.allowedTools.length} выбрано
          </span>
        }
      >
        {draft.allowedTools.length === 0 ? null : (
          <ul
            className="dsh-qa-settings__chips"
            data-testid="qa-settings-skill-tools-chips"
          >
            {draft.allowedTools.map((name) => {
              const unavailable = catalogKnown && !availableSet.has(name);
              return (
                <li
                  key={name}
                  className={
                    unavailable
                      ? "dsh-qa-settings__chip dsh-qa-settings__chip--unavailable"
                      : "dsh-qa-settings__chip"
                  }
                  data-testid="qa-settings-skill-tool-chip"
                >
                  <span data-testid="qa-settings-skill-tool-chip-name">
                    {name}
                  </span>
                  <button
                    type="button"
                    className="dsh-qa-settings__chip-remove"
                    data-testid="qa-settings-skill-tool-chip-remove"
                    aria-label={`Убрать инструмент ${name}`}
                    title={
                      unavailable
                        ? "Сейчас недоступен в этой конфигурации; останется в файле до удаления"
                        : "Убрать инструмент"
                    }
                    onClick={() => removeTool(name)}
                  >
                    ×
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <QaSettingsButton
          testId="qa-settings-skill-tools-add"
          label="Добавить инструменты"
          onClick={() => setPickerOpen(true)}
        />
        <p
          className="dsh-qa-settings__field-hint"
          data-testid="qa-settings-skill-tools-hint"
        >
          {SKILLS_TOOLS_HINT}
        </p>
      </QaSettingsSection>
      <QaSettingsField
        testId="qa-settings-skill-body"
        label="Инструкции"
        hint="Markdown. Это тело навыка — ассистент читает его, когда применяет навык."
      >
        <textarea
          className="dsh-qa-settings__code"
          data-testid="qa-settings-skill-body-input"
          rows={12}
          value={draft.body}
          spellCheck={false}
          placeholder={"# Заголовок\n\n1. Первый шаг\n2. Второй шаг"}
          onChange={(event) => update({ body: event.currentTarget.value })}
        />
      </QaSettingsField>
      <SkillDiagnostics
        diagnostics={mergeDiagnostics(
          storedDiagnostics,
          diagnostics,
          props.validation.diagnostics,
        )}
      />
      <QaSettingsSection
        testId="qa-settings-skill-advanced"
        title="Дополнительно"
      >
        <QaSettingsButton
          testId="qa-settings-skill-advanced-toggle"
          label={advancedOpen ? "Скрыть" : "Показать"}
          onClick={() => setAdvancedOpen((current) => !current)}
        />
        {advancedOpen ? (
          <div
            className="dsh-qa-settings__advanced"
            data-testid="qa-settings-skill-advanced-body"
          >
            {document === null ? null : (
              <p
                className="dsh-qa-settings__field-hint"
                data-testid="qa-settings-skill-source"
              >
                Файл навыка: <code>{document.sourcePath}</code>
              </p>
            )}
            {Object.keys(extraFrontmatter).length === 0 ? null : (
              <div data-testid="qa-settings-skill-frontmatter">
                <p
                  className="dsh-qa-settings__field-hint"
                  data-testid="qa-settings-skill-frontmatter-label"
                >
                  Сохраняемые поля frontmatter:
                </p>
                <pre
                  className="dsh-qa-settings__preview"
                  data-testid="qa-settings-skill-frontmatter-preview"
                >
                  {JSON.stringify(extraFrontmatter, null, 2)}
                </pre>
              </div>
            )}
            <div data-testid="qa-settings-skill-preview">
              <p
                className="dsh-qa-settings__field-hint"
                data-testid="qa-settings-skill-preview-label"
              >
                Предпросмотр SKILL.md
                {props.validation.pending ? " (проверка…)" : ""}:
              </p>
              <pre
                className="dsh-qa-settings__preview"
                data-testid="qa-settings-skill-preview-file"
              >
                {props.validation.preview}
              </pre>
            </div>
          </div>
        ) : null}
      </QaSettingsSection>
      <QaSkillToolPicker
        open={pickerOpen}
        tools={props.tools}
        toolsError={props.toolsError}
        selected={draft.allowedTools}
        onClose={() => setPickerOpen(false)}
        onApply={(tools) => {
          update({ allowedTools: tools });
          setPickerOpen(false);
        }}
      />
      <QaModal
        open={confirmDelete}
        title="Удалить навык"
        closeLabel="Закрыть подтверждение удаления"
        onClose={() => setConfirmDelete(false)}
        footer={
          <>
            <QaSettingsButton
              testId="qa-settings-skill-delete-cancel"
              label="Отмена"
              onClick={() => setConfirmDelete(false)}
            />
            <QaSettingsButton
              testId="qa-settings-skill-delete-confirm"
              tone="danger"
              label="Удалить навык"
              onClick={() => {
                setConfirmDelete(false);
                props.onDelete();
              }}
            />
          </>
        }
      >
        <p
          className="dsh-qa-settings__lead"
          data-testid="qa-settings-skill-delete-lead"
        >
          Удалить навык «{draft.name.trim() || "без названия"}»? Его можно будет
          восстановить вручную из корзины.
        </p>
      </QaModal>
    </form>
  );
}

function SkillDiagnostics(props: {
  readonly diagnostics: readonly QaSkillDiagnostic[];
}) {
  const errors = props.diagnostics.filter(
    (entry) => entry.severity === "error",
  );
  const warnings = props.diagnostics.filter(
    (entry) => entry.severity === "warning",
  );
  if (errors.length === 0 && warnings.length === 0) return null;
  return (
    <ul
      className="dsh-qa-settings__diagnostics"
      data-testid="qa-settings-skill-diagnostics"
    >
      {[...errors, ...warnings].map((entry, index) => (
        <li
          key={`${entry.code}:${entry.detail ?? ""}:${String(index)}`}
          className={
            entry.severity === "error"
              ? "dsh-qa-settings__diagnostic dsh-qa-settings__diagnostic--error"
              : "dsh-qa-settings__diagnostic"
          }
          data-testid={
            entry.severity === "error"
              ? "qa-settings-skill-diagnostic-error"
              : "qa-settings-skill-diagnostic-warning"
          }
        >
          {diagnosticMessage(entry)}
        </li>
      ))}
    </ul>
  );
}
