// @vitest-environment jsdom

import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { QaComposer } from "../../../src/client/components/QaComposer.js";
import type { QaAttachmentDraft } from "../../../src/types.js";
import { DEFAULT_ATTACHMENT_LIMITS } from "../../helpers/attachments.js";
import {
  DISABLED_SLASH_VIEW,
  DEFAULT_SLASH_POLICY,
  readySlash,
  slashEntry,
} from "../../helpers/slash.js";
import { settle } from "../../helpers/act.js";
import { legacy, snapshot } from "../../helpers/conversation-fakes.js";
import { Source } from "../../helpers/session-fakes.js";
import type { QaSessionAnalyticsSources } from "../../../src/client/session-analytics.js";

/** Mount one composer over a fixed policy, returning its change spy. */
function mount(overrides: Partial<Parameters<typeof QaComposer>[0]> = {}): {
  onAttachmentsChange: ReturnType<typeof vi.fn>;
} {
  const onAttachmentsChange = vi.fn();
  render(
    <QaComposer
      placeholder="Ask"
      attachments={[]}
      limits={DEFAULT_ATTACHMENT_LIMITS}
      onAttachmentsChange={onAttachmentsChange}
      canSend
      canStop={false}
      running={false}
      showStop
      status={null}
      slash={DISABLED_SLASH_VIEW}
      slashPolicy={DEFAULT_SLASH_POLICY}
      onSend={vi.fn(async () => true)}
      onSlashOpen={vi.fn()}
      onStop={vi.fn()}
      {...overrides}
    />,
  );
  return { onAttachmentsChange };
}

/** One paste event carrying plain text, the way the browser delivers it. */
function pasteText(input: HTMLElement, text: string): void {
  fireEvent.paste(input, {
    clipboardData: {
      files: [],
      getData: () => text,
    },
  });
}

describe("QA composer", () => {
  const openMenu = () =>
    fireEvent.click(
      screen.getByRole("button", { name: "Добавить файл или источник" }),
    );
  it("opens the original multi-file picker, with no source section for an unentitled account", () => {
    mount();
    const picker = screen.getByTestId(
      "qa-composer-file-input",
    ) as HTMLInputElement;
    const click = vi.spyOn(picker, "click");
    openMenu();
    expect(screen.queryByText("Источники поиска")).toBeNull();
    const rows = screen.getAllByRole("menuitem");
    expect(rows).toHaveLength(1);
    fireEvent.click(rows[0]!);
    expect(click).toHaveBeenCalledOnce();
    expect(picker.multiple).toBe(true);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("replaces only the source at the file limit and retains the draft when refused", async () => {
    const manual = (name: string, label: string) =>
      slashEntry("skill", name, {
        searchSource: { label },
      });
    const a = manual("project-docs", "Проектная документация");
    const library = manual("library", "Справочник");
    const files: QaAttachmentDraft[] = [
      {
        kind: "file",
        id: "a",
        name: "a.md",
        bytes: 5,
        blob: new Blob(["hello"]),
      },
    ];
    const send = vi
      .fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    mount({
      slash: readySlash([a, library]),
      attachments: files,
      limits: { ...DEFAULT_ATTACHMENT_LIMITS, maxPending: 1 },
      onSend: send,
    });
    openMenu();
    expect(
      (
        screen.getByRole("menuitem", {
          name: "Прикрепить файл",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    fireEvent.click(
      screen.getByRole("menuitem", { name: "Проектная документация" }),
    );
    expect(screen.getByText("Проектная документация")).toBeTruthy();
    openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Справочник" }));
    expect(screen.queryByText("Проектная документация")).toBeNull();
    const input = screen.getByRole("combobox") as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "Вопрос" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await settle();
    expect(input.value).toBe("Вопрос");
    expect(screen.getByText("Только для этого сообщения")).toBeTruthy();
    expect(send).toHaveBeenCalledWith("Вопрос", files, null, library);
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() =>
      expect(screen.queryByText("Только для этого сообщения")).toBeNull(),
    );
    expect(input.value).toBe("");
  });

  it("restores keyboard focus on Escape and dismisses on an outside pointer", () => {
    mount({
      slash: readySlash([
        slashEntry("skill", "docs", {
          searchSource: { label: "Документы" },
        }),
      ]),
    });
    const plus = screen.getByRole("button", {
      name: "Добавить файл или источник",
    });
    fireEvent.keyDown(plus, { key: "ArrowDown" });
    expect(document.activeElement?.textContent).toBe("Прикрепить файл");
    fireEvent.keyDown(document.activeElement!, { key: "End" });
    expect(document.activeElement?.textContent).toBe("Документы");
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(document.activeElement).toBe(plus);
    openMenu();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("menu")).toBeNull();
    openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Документы" }));
    expect(screen.getByText("Документы")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Убрать источник" }));
    expect(screen.queryByText("Только для этого сообщения")).toBeNull();
  });
  it("explains Fast in the tooltip without a persistent mode hint", () => {
    const changed = vi.fn();
    mount({ answerModes: ["fast", "deep"], onAnswerModesChange: changed });
    const toggle = screen.getByTestId("qa-composer-modes");
    expect(toggle.textContent).toContain("Fast + Deep Thinking");
    expect(screen.queryByRole("status")).toBeNull();
    expect(
      document.getElementById(toggle.getAttribute("aria-describedby")!)
        ?.textContent,
    ).toMatch(/Проверка документов перед согласованием сохраняется/u);
    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole("checkbox", { name: "Fast" }));
    expect(changed).toHaveBeenCalledWith(["deep"]);
  });

  it("enables Fast by an explicit click without a persistent mode hint", () => {
    const changed = vi.fn();
    mount({ answerModes: ["deep"], onAnswerModesChange: changed });
    expect(screen.queryByRole("status")).toBeNull();
    fireEvent.click(screen.getByTestId("qa-composer-modes"));
    fireEvent.click(screen.getByRole("checkbox", { name: "Fast" }));
    expect(changed).toHaveBeenCalledWith(["fast", "deep"]);
  });

  it("keeps analytics beside the modes and shows live Host figures in three views", () => {
    const pressure = new Source<unknown>({
      projectedTokens: 133_000,
      contextWindow: 262_144,
    });
    const faces = new Map<string, Source<unknown>>([
      ["contextPressure", pressure],
      [
        "contextBreakdown",
        new Source({
          systemTokens: 8000,
          toolsTokens: 21000,
          messageTokens: 96000,
        }),
      ],
      [
        "tokenUsage",
        new Source({
          uncachedInputTokens: 500,
          cacheReadTokens: 9000,
          cacheWriteTokens: 500,
          outputTokens: 116,
        }),
      ],
      [
        "sessionStats",
        new Source({
          turns: 8,
          steps: 116,
          llmMs: 1_473_000,
          toolMs: 284_000,
          ttftMs: 5800,
          ttftSteps: 2,
          decodeMs: 1000,
          decodeTokens: 116,
        }),
      ],
    ]);
    const analyticsSources: QaSessionAnalyticsSources = {
      projections: { faceOf: (key) => faces.get(key)! },
      conversation: new Source(snapshot()),
    };
    mount({
      analyticsSources,
      answerModes: ["deep"],
      onAnswerModesChange: vi.fn(),
    });
    const modes = screen.getByRole("button", {
      name: "Режимы ответа: Deep Thinking",
    });
    const trigger = screen.getByRole("button", {
      name: "Аналитика сессии, занято 51% контекста",
    });
    expect(modes.closest(".dsh-qa-modes")?.nextElementSibling).toBe(trigger);
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    const overview = screen.getByRole("dialog", { name: "Аналитика сессии" });
    const context = within(overview).getByRole("button", { name: /Контекст/u });
    expect(document.activeElement).toBe(context);
    fireEvent.click(context);
    expect(screen.getByText("Системный промпт")).toBeTruthy();
    act(() =>
      pressure.set({ projectedTokens: 196_608, contextWindow: 262_144 }),
    );
    expect(trigger.textContent).toBe("75%");
    expect(screen.getByText("Занято 75%")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Назад к сводке" }));
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: /Контекст/u }),
    );

    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" });
    const tokens = within(screen.getByRole("dialog", { name: "Токены" }));
    expect(tokens.getByText("Входные с записью в кэш")).toBeTruthy();
    expect(tokens.getByText("90%")).toBeTruthy();
    expect(tokens.getByText(/10\s116 ток\./u)).toBeTruthy();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowLeft" });
    fireEvent.click(screen.getByRole("button", { name: /^Сессия/u }));
    const stats = within(screen.getByRole("dialog", { name: "Сессия" }));
    expect(stats.getByText("2,9 с")).toBeTruthy();
    expect(stats.getByText("116 ток/с")).toBeTruthy();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);

    fireEvent.click(trigger);
    fireEvent.pointerDown(modes);
    fireEvent.click(modes);
    expect(
      screen.queryByRole("dialog", { name: "Аналитика сессии" }),
    ).toBeNull();
    expect(screen.getByRole("checkbox", { name: "Fast" })).toBeTruthy();
  });

  it("shows only observed data and identifies the loaded-history fallback", () => {
    const unserved = new Source(undefined);
    const conversation = new Source(snapshot());
    mount({
      analyticsSources: {
        projections: { faceOf: () => unserved },
        conversation,
      },
    });
    expect(screen.queryByTestId("qa-composer-analytics")).toBeNull();
    act(() =>
      conversation.set(
        snapshot(
          legacy({
            nodes: [
              {
                kind: "assistant",
                seq: 3,
                time: 4_000,
                turn: 1,
                step: 1,
                blocks: [{ kind: "text", text: "Ответ" }],
                timing: {
                  stepStartTime: 1_000,
                  firstTokenTime: 2_000,
                  completedTime: 4_000,
                },
              },
            ],
          }),
        ),
      ),
    );
    const trigger = screen.getByTestId("qa-composer-analytics");
    expect(trigger.textContent).toBe("—");
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("button", { name: /^Сессия/u }));
    const stats = within(screen.getByRole("dialog", { name: "Сессия" }));
    expect(stats.getByText("По загруженной истории")).toBeTruthy();
    expect(stats.getByText("3 с")).toBeTruthy();
    expect(stats.getByText("1 с")).toBeTruthy();
    expect(stats.getByText("—")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Назад к сводке" }));
    fireEvent.click(screen.getByRole("button", { name: /^Токены/u }));
    expect(
      within(screen.getByRole("dialog", { name: "Токены" })).getByText(
        "Нет данных",
      ),
    ).toBeTruthy();
  });

  it("sends on Enter and preserves Shift+Enter", async () => {
    const send = vi.fn(async () => true);
    mount({ onSend: send });
    const input = screen.getByLabelText("Задать вопрос");
    fireEvent.change(input, { target: { value: "hello" } });
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    expect(send).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(send).toHaveBeenCalledWith("hello", [], null);
    // The composer releases its draft once the accepted send resolves.
    await settle();
  });

  it("shows a real Stop button during generation", () => {
    mount({ canSend: false, canStop: true, running: true, status: "Скребу…" });
    expect(
      (screen.getByRole("button", { name: "Остановить" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
    expect(screen.queryByRole("button", { name: "Отправить" })).toBeNull();
  });

  it("offers a queue send beside Stop while a turn runs", async () => {
    const send = vi.fn(async () => true);
    mount({
      canSend: true,
      canStop: true,
      running: true,
      status: "Скребу…",
      onSend: send,
    });
    const field = screen.getByLabelText("Задать вопрос");
    fireEvent.change(field, { target: { value: "пока отвечают" } });
    const queued = screen.getByRole("button", { name: "Отправить в очередь" });
    expect((queued as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByRole("button", { name: "Остановить" })).toBeTruthy();
    // Enter still works while the agent talks: the message waits its turn.
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith("пока отвечают", [], null),
    );
  });

  it("renders the running status inside the composer", () => {
    mount({
      canSend: false,
      canStop: true,
      running: true,
      status: "Скребу по сусекам…",
    });
    expect(screen.getByTestId("qa-composer-hint").textContent).toBe(
      "Скребу по сусекам…",
    );
  });

  it("places the model control beside attachments without keyboard instructions", () => {
    mount({ modelSelector: <button type="button">Qwen</button> });
    const model = screen.getByRole("button", { name: "Qwen" });
    expect(model.closest(".dsh-qa-composer__toolbar")).toBeTruthy();
    expect(screen.getByTestId("qa-composer-attach").nextElementSibling).toBe(
      model.parentElement,
    );
    expect(screen.queryByTestId("qa-composer-hint")).toBeNull();
    expect(screen.queryByText(/Enter:/u)).toBeNull();
  });

  it("sends a quick question from the empty-chat shortcuts", async () => {
    const send = vi.fn(async () => true);
    mount({
      onSend: send,
      placeholder: "Спросите",
      quickQuestions: [
        { label: "Что ты умеешь?", prompt: "Что ты умеешь?" },
        { label: "С чего начать?", prompt: "С чего начать?" },
      ],
    });
    fireEvent.click(screen.getByRole("button", { name: "Что ты умеешь?" }));
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith("Что ты умеешь?", [], null),
    );
  });

  it("shows the label but sends the prompt of a starter", async () => {
    const send = vi.fn(async () => true);
    mount({
      onSend: send,
      quickQuestions: [
        { label: "Мои задачи", prompt: "Найди мои открытые задачи в Jira" },
      ],
    });
    fireEvent.click(screen.getByRole("button", { name: "Мои задачи" }));
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith(
        "Найди мои открытые задачи в Jira",
        [],
        null,
      ),
    );
  });

  it("turns a long paste into an attachment named after its line count", () => {
    const { onAttachmentsChange } = mount();
    const input = screen.getByLabelText("Задать вопрос");
    pasteText(
      input,
      `${Array.from({ length: 260 }, (_, i) => `line ${String(i)}`).join("\n")}\n`,
    );
    expect(onAttachmentsChange).toHaveBeenCalledTimes(1);
    const drafts = onAttachmentsChange.mock
      .calls[0]?.[0] as QaAttachmentDraft[];
    expect(drafts).toHaveLength(1);
    const stored = drafts[0];
    expect(stored).toMatchObject({
      kind: "file",
      name: "Вставленный текст (260 строк).txt",
    });
    expect(stored?.kind === "file" ? stored.bytes : 0).toBeGreaterThan(0);
  });

  it("keeps a short paste in the field", () => {
    const { onAttachmentsChange } = mount();
    pasteText(screen.getByLabelText("Задать вопрос"), "строка\nстрока\n");
    expect(onAttachmentsChange).not.toHaveBeenCalled();
  });

  it("never converts a paste when the threshold is off", () => {
    const { onAttachmentsChange } = mount({
      limits: { ...DEFAULT_ATTACHMENT_LIMITS, pastedTextLines: 0 },
    });
    pasteText(
      screen.getByLabelText("Задать вопрос"),
      Array.from({ length: 500 }, () => "x").join("\n"),
    );
    expect(onAttachmentsChange).not.toHaveBeenCalled();
  });

  it("renders a pending file card and drops it on request", () => {
    const draft: QaAttachmentDraft = {
      kind: "file",
      id: "file-1",
      name: "spec.md",
      bytes: 19_456,
      blob: new Blob(["# spec"]),
    };
    const onAttachmentsChange = vi.fn();
    render(
      <QaComposer
        placeholder="Ask"
        attachments={[draft]}
        limits={DEFAULT_ATTACHMENT_LIMITS}
        onAttachmentsChange={onAttachmentsChange}
        canSend
        canStop={false}
        running={false}
        showStop
        status={null}
        onSend={vi.fn(async () => true)}
        slash={DISABLED_SLASH_VIEW}
        slashPolicy={DEFAULT_SLASH_POLICY}
        onSlashOpen={vi.fn()}
        onStop={vi.fn()}
      />,
    );
    const chip = within(screen.getByTestId("qa-composer-files")).getByTestId(
      "qa-file",
    );
    expect(within(chip).getByTestId("qa-file-name").textContent).toBe(
      "spec.md",
    );
    expect(within(chip).getByTestId("qa-file-size").textContent).toBe("19 КБ");
    fireEvent.click(
      within(chip).getByRole("button", { name: "Убрать spec.md" }),
    );
    expect(onAttachmentsChange).toHaveBeenCalledWith([]);
  });

  it("refuses attachments past the pending cap", async () => {
    const { onAttachmentsChange } = mount({
      limits: { ...DEFAULT_ATTACHMENT_LIMITS, maxPending: 1 },
      attachments: [
        {
          kind: "file",
          id: "file-1",
          name: "spec.md",
          bytes: 10,
          blob: new Blob(["x"]),
        },
      ],
    });
    const input = screen.getByTestId(
      "qa-composer-file-input",
    ) as HTMLInputElement;
    Object.defineProperty(input, "files", {
      value: [new File(["hello"], "note.txt", { type: "text/plain" })],
    });
    fireEvent.change(input);
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain(
        "Не больше 1 вложений",
      ),
    );
    expect(onAttachmentsChange).not.toHaveBeenCalled();
  });

  it("refuses file attachments once the deployment turns them off", async () => {
    const { onAttachmentsChange } = mount({
      limits: { ...DEFAULT_ATTACHMENT_LIMITS, textFiles: false },
    });
    const input = screen.getByTestId(
      "qa-composer-file-input",
    ) as HTMLInputElement;
    Object.defineProperty(input, "files", {
      value: [new File(["hello"], "note.txt", { type: "text/plain" })],
    });
    fireEvent.change(input);
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain(
        "только изображения",
      ),
    );
    expect(onAttachmentsChange).not.toHaveBeenCalled();
  });

  it("drops the refusal once a prompt has sent", async () => {
    // The line names a file the reader tried to add; sending empties the tray,
    // and a refusal left over an empty tray describes nothing but the past.
    const { onAttachmentsChange } = mount({
      limits: { ...DEFAULT_ATTACHMENT_LIMITS, maxPending: 1 },
      attachments: [
        {
          kind: "file",
          id: "file-1",
          name: "spec.md",
          bytes: 10,
          blob: new Blob(["x"]),
        },
      ],
    });
    const input = screen.getByTestId(
      "qa-composer-file-input",
    ) as HTMLInputElement;
    Object.defineProperty(input, "files", {
      value: [new File(["hello"], "note.txt", { type: "text/plain" })],
    });
    fireEvent.change(input);
    await waitFor(() =>
      expect(screen.getByTestId("qa-composer-attachment-error")).toBeTruthy(),
    );
    const prompt = screen.getByTestId(
      "qa-composer-input",
    ) as HTMLTextAreaElement;
    fireEvent.change(prompt, { target: { value: "Продолжим" } });
    fireEvent.keyDown(prompt, { key: "Enter" });
    await waitFor(() =>
      expect(screen.queryByTestId("qa-composer-attachment-error")).toBeNull(),
    );
    expect(onAttachmentsChange).toHaveBeenLastCalledWith([]);
  });
});
