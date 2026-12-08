import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { rpc } from "./smoke-helpers.mjs";

const demoTitle = "Подготовка к встрече";
const ordinaryPrompt = "Продолжи обсуждение без дополнительного источника.";
const demoPrompt = "Что стоит обсудить на первой встрече по проекту?";
const demoReply = `## ${demoTitle}

Назначьте на встречу три решения. Для каждого заранее укажите участника, который сможет его принять.

| Вопрос | Что зафиксировать |
| --- | --- |
| Какой результат нужен? | Один пример готовой работы |
| Что входит в первую версию? | Обязательные задачи и то, что подождёт |
| Как проверить результат? | Критерии приёмки и дату проверки |

### После встречи

Отправьте участникам список решений. Для открытых вопросов запишите ответственного и срок.`;

// A deterministic local provider gives the browser a real persisted turn
// (and therefore real resize handles) without an account at an LLM provider.
export async function startLayoutProvider(archive) {
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const part of req) chunks.push(part);
    let call = false;
    let callId = "archive-read";
    let reply = demoReply;
    if (archive) {
      const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const ordinary = input.messages?.some(
        (m) =>
          m.role === "user" &&
          JSON.stringify(m.content).includes(ordinaryPrompt),
      );
      if (
        !ordinary &&
        input.messages?.some(
          (m) =>
            m.role === "tool" &&
            JSON.stringify(m.content).includes("Pressure | 47.25 kPa") &&
            JSON.stringify(m.content).includes("Equipment, table 1, row 1"),
        )
      ) {
        archive.delivered = true;
        reply += "\n\n47.25 kPa — Equipment, table 1, row 1";
      }
      const readerVisible = input.tools?.some(
        (t) => t.function?.name === "qa_read_selected_source",
      );
      const toolResults = input.messages?.filter((m) => m.role === "tool");
      if (!ordinary && toolResults?.length)
        archive.selectedResults = toolResults.map((m) =>
          JSON.stringify(m.content).slice(0, 500),
        );
      if (ordinary) {
        archive.ordinaryObserved = true;
        if (
          toolResults?.some(
            (m) =>
              m.tool_call_id === "ordinary-archive-read" &&
              /unknown tool|Не удалось получить данные|not allowed|not available|outside the capability profile/iu.test(
                JSON.stringify(m.content),
              ),
          )
        )
          archive.ordinaryRefused = true;
      }
      call =
        (ordinary
          ? !archive.ordinaryRequested
          : !archive.requested &&
            input.messages?.some(
              (m) =>
                m.role === "user" &&
                JSON.stringify(m.content).includes(demoPrompt),
            )) && readerVisible;
      if (call) {
        if (ordinary) archive.ordinaryRequested = true;
        else archive.requested = true;
      }
      if (ordinary) callId = "ordinary-archive-read";
    }
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    for (const choice of call
      ? [
          {
            index: 0,
            delta: {
              role: "assistant",
              tool_calls: [
                {
                  index: 0,
                  id: callId,
                  type: "function",
                  function: {
                    name: "qa_read_selected_source",
                    arguments: JSON.stringify({
                      action: "read",
                      path: "equipment.docx",
                    }),
                  },
                },
              ],
            },
            finish_reason: null,
          },
          { index: 0, delta: {}, finish_reason: "tool_calls" },
        ]
      : [
          {
            index: 0,
            delta: { role: "assistant", content: reply },
            finish_reason: null,
          },
          { index: 0, delta: {}, finish_reason: "stop" },
        ]) {
      res.write(
        `data: ${JSON.stringify({ id: "layout", object: "chat.completion.chunk", created: 1, model: "layout-demo", choices: [choice] })}\n\n`,
      );
    }
    res.write(
      `data: ${JSON.stringify({
        id: "layout",
        object: "chat.completion.chunk",
        created: 1,
        model: "layout-demo",
        choices: [],
        usage: {
          prompt_tokens: 120,
          completion_tokens: 48,
          total_tokens: 168,
          prompt_tokens_details: { cached_tokens: 60 },
        },
      })}\n\n`,
    );
    res.end("data: [DONE]\n\n");
  });
  await new Promise((resolve, reject) =>
    server.once("error", reject).listen(0, "127.0.0.1", resolve),
  );
  return server;
}

export async function openProfileAppearance(page) {
  const account = page.getByTestId("qa-surface-sidebar-account-name");
  const history = page.getByTestId("qa-surface-header-history");
  if (!(await account.isVisible()) && (await history.isVisible()))
    await history.click();
  await account.click();
  await page.getByRole("tab", { name: "Общие", exact: true }).click();
}

export async function chooseProfileTheme(page, label) {
  await openProfileAppearance(page);
  await page.getByRole("button", { name: label, exact: true }).click();
  await page.getByRole("button", { name: "Закрыть настройки" }).click();
  const history = page.getByTestId("qa-surface-header-history");
  if (
    (await history.isVisible()) &&
    (await history.getAttribute("aria-expanded")) === "true"
  ) {
    const scrim = page.getByTestId("qa-surface-sidebar-scrim");
    const box = await scrim.boundingBox();
    await scrim.click({ position: { x: box.width - 4, y: box.height / 2 } });
  }
}

async function checkSessionAnalytics(page, screenshot) {
  const trigger = page.getByTestId("qa-composer-analytics");
  const modes = page.getByTestId("qa-composer-modes");
  const overview = page.getByRole("dialog", { name: "Аналитика сессии" });
  await trigger.waitFor();
  assert.match(await trigger.innerText(), /^\d+%$/u);
  await modes.click();
  const fast = page.getByRole("checkbox", { name: "Fast" });
  const rag = page.getByRole("checkbox", { name: "RAG Priority" });
  const prior = [await fast.isChecked(), await rag.isChecked()];
  for (const [index, option] of [fast, rag].entries())
    if (!prior[index]) await option.check();
  await trigger.click();
  await overview.waitFor();
  assert.equal(await fast.count(), 0, "analytics displaced the modes popup");
  const context = overview.getByTestId("qa-composer-analytics-context");
  await context.click();
  const composition = page.getByRole("dialog", { name: "Контекст" });
  await composition.getByText("Системный промпт").waitFor();
  await composition.getByTestId("qa-composer-analytics-back").click();
  await overview.getByTestId("qa-composer-analytics-tokens").click();
  const tokens = page.getByRole("dialog", { name: "Токены" });
  await tokens.getByText("50%", { exact: true }).waitFor();
  await tokens.getByTestId("qa-composer-analytics-back").click();
  await overview.getByTestId("qa-composer-analytics-session").click();
  const stats = page.getByRole("dialog", { name: "Сессия" });
  await stats.getByText("До первого токена, среднее").waitFor();
  await stats.getByTestId("qa-composer-analytics-back").click();
  const panel = await overview.boundingBox();
  const ring = await trigger.boundingBox();
  const modeBox = await modes.boundingBox();
  const send = await page.getByTestId("qa-composer-send").boundingBox();
  assert.ok(panel.x >= 0 && panel.x + panel.width <= page.viewportSize().width);
  assert.ok(panel.y >= 0 && panel.y + panel.height <= ring.y);
  assert.ok(
    modeBox.x + modeBox.width <= ring.x && ring.x + ring.width <= send.x,
  );
  await screenshot("phone-session-analytics");
  await page.keyboard.press("Escape");
  assert.equal(await overview.count(), 0);
  assert.ok(
    await trigger.evaluate((el) => el === el.ownerDocument.activeElement),
  );
  await modes.click();
  for (const [index, option] of [fast, rag].entries())
    if (!prior[index]) await option.uncheck();
  await page.keyboard.press("Escape");
  console.log(
    "packed QA session analytics: context, tokens, timings and modes passed",
  );
}

/** Provision an archive source reachable from the account's other role. */
export async function grantLayoutSearchSource(origin, cookie, session) {
  const call = (method, args) =>
    rpc(
      origin,
      "qaSurface/" + method,
      { args: { token: session.token, ...args } },
      cookie,
    );
  const name = "search-demo-docs";
  await call("adminSkillSave", {
    scope: { kind: "shared" },
    name: null,
    input: {
      name,
      description: "Look up the demo documentation",
      whenToUse: null,
      modelInvocable: false,
      userInvocable: true,
      allowedTools: [],
      body: "Answer the user's question using the demo documentation.",
      expectedRevision: null,
    },
  });
  const { config } = await call("accessAdminSnapshot", {});
  const catalogFor = (role) =>
    call("slashCatalog", {
      sessionId: "qa-slash-draft:" + JSON.stringify([role, false]),
    });
  assert.ok(!JSON.stringify(await catalogFor("general")).includes(name));
  const general = config.subroles.find((role) => role.id === "general");
  const reader = {
    ...general,
    id: "demo-reader",
    name: "Demo reader",
    capabilities: {
      ...general.capabilities,
      tools: {
        ...general.capabilities.tools,
        always: [
          ...general.capabilities.tools.always,
          "qa_read_selected_source",
        ],
      },
      skills: [...general.capabilities.skills, name],
    },
  };
  await call("accessCreateSubrole", { input: reader });
  await call("accessUpdateAssignment", {
    userId: session.user.id,
    input: {
      allowedSubroles: ["general", reader.id],
      defaultSubrole: "general",
    },
  });
  for (const role of ["general", reader.id]) {
    const catalog = await catalogFor(role);
    assert.equal(
      catalog.entries.some(
        (entry) =>
          entry.name === name && entry.searchSource?.label === "Документация",
      ),
      true,
    );
  }
}

/** Real reload goes through the account gate before it mounts the chat. */
export async function runChatLayoutPass(
  page,
  { origin, cookie, token, sessionId, ownerName, withSearchSource },
) {
  const evidence = process.env.DSH_QA_LAYOUT_EVIDENCE_DIR;
  if (evidence) await mkdir(evidence, { recursive: true });
  const shot = async (name) => {
    if (evidence)
      await page.screenshot({ path: join(evidence, name + ".png") });
  };
  await page.setViewportSize({ width: 1600, height: 900 });
  const chat = page.getByTestId("qa-surface-chat");
  const composer = page.locator(".dsh-qa-footer__inner");
  await page
    .getByRole("button", { name: "Добавить файл или источник" })
    .click();
  if (withSearchSource) {
    await page
      .getByRole("menuitem", { name: "Документация", exact: true })
      .waitFor();
    await shot("composer-source-menu");
    await page
      .getByRole("menuitem", { name: "Документация", exact: true })
      .click();
    await composer.getByText("Документация").waitFor();
    await shot("composer-source-selected");
    await page
      .getByRole("button", { name: "Добавить файл или источник" })
      .click();
  }
  const [picker] = await Promise.all([
    page.waitForEvent("filechooser"),
    page
      .getByTestId("qa-composer-add-menu")
      .getByTestId("qa-composer-add-file")
      .click(),
  ]);
  assert.ok(picker.isMultiple());
  await picker.setFiles({
    name: "agenda.md",
    mimeType: "text/markdown",
    buffer: Buffer.from(
      "# Повестка встречи\n\nЦель, объём первой версии и критерии приёмки.",
    ),
  });
  await page.getByTestId("qa-composer-input").fill(demoPrompt);
  await page.getByTestId("qa-composer-send").click();
  const reply = page.getByRole("heading", { name: demoTitle, exact: true });
  try {
    await reply.waitFor();
  } catch (error) {
    const notice = await page.getByTestId("qa-surface-error").allTextContents();
    const transcript = await chat
      .getByTestId("qa-message-content")
      .allTextContents();
    throw new Error(
      `The synthetic layout answer did not arrive: ${JSON.stringify({ notice, transcript })}`,
      { cause: error },
    );
  }
  if (withSearchSource) {
    await page
      .getByTestId("qa-message-content")
      .getByText("Документация")
      .waitFor();
    assert.equal(
      await composer.getByText("Только для этого сообщения").count(),
      0,
    );
  }
  const handle = await page
    .getByTestId("qa-surface-width-handle-right")
    .boundingBox();
  const start = (await composer.boundingBox()).width;
  const x = handle.x + handle.width / 2,
    y = handle.y + 40;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + (960 - start) / 2, y, { steps: 4 });
  await page.mouse.up();
  const selectedWidth = (await composer.boundingBox()).width;
  assert.ok(
    Math.abs(selectedWidth - 960) <= 2,
    "drag chose the requested width",
  );
  await page.reload();
  await chat.waitFor();
  await reply.waitFor();
  const byline = page
    .getByTestId("qa-message")
    .filter({ hasText: demoPrompt })
    .getByTestId("qa-message-author");
  assert.equal(
    await byline.count(),
    0,
    "private prompt has no byline after reload",
  );
  const readingWidth = await composer.evaluate(
    (el) => el.getBoundingClientRect().width,
  );
  assert.equal(
    readingWidth,
    selectedWidth,
    "restore width on authenticated reload without moving the pointer",
  );
  const header = page.getByTestId("qa-surface-header");
  assert.equal(
    await header.getByRole("group", { name: "Тема оформления" }).count(),
    0,
  );
  const headerHeight = (await header.boundingBox()).height;
  assert.ok(headerHeight <= 52, "desktop header fits in one row");
  await shot("chat");
  await openProfileAppearance(page);
  await shot("appearance");
  const closeSettings = page.getByRole("button", { name: "Закрыть настройки" });
  await closeSettings.focus();
  await page.keyboard.press("Shift+Tab");
  const settings = page.getByRole("dialog").filter({ has: closeSettings });
  assert.ok(
    await settings.evaluate((el) =>
      el.contains(el.ownerDocument.activeElement),
    ),
    "reverse Tab stays inside settings",
  );
  await page.keyboard.press("Tab");
  assert.ok(
    await closeSettings.evaluate((el) => el === el.ownerDocument.activeElement),
    "forward Tab returns to the close button",
  );
  await page.keyboard.press("Escape");
  assert.ok(
    await page
      .getByTestId("qa-surface-sidebar-account-name")
      .evaluate((el) => el === el.ownerDocument.activeElement),
    "closing settings returns focus to the profile button",
  );
  await page.getByTestId("qa-surface-header-sources").click();
  const separator = page.getByRole("separator", {
    name: "Ширина правой панели",
  });
  await separator.press("End");
  const rail = page.getByTestId("qa-surface-rail");
  const panelWidth = (await rail.boundingBox()).width;
  assert.ok(panelWidth > 720, "wide document pane");
  const chatWidth = (await chat.boundingBox()).width;
  assert.equal(chatWidth, 320, "conversation keeps its reserved width");
  assert.ok(
    (await composer.boundingBox()).width >= 280,
    "composer fills the narrow conversation",
  );
  const headerFits = () =>
    header.evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
  assert.ok(await headerFits(), "header controls do not spill into the panel");
  await shot("wide-panel");
  await page.getByTestId("qa-surface-rail-tab-files").click();
  await page
    .getByTestId("qa-files-panel")
    .getByRole("button", { name: "Открыть agenda.md", exact: true })
    .click();
  await rail
    .getByText("Цель, объём первой версии и критерии приёмки.", { exact: true })
    .waitFor();
  assert.equal(
    (await rail.boundingBox()).width,
    panelWidth,
    "document preview uses the expanded pane",
  );
  await shot("files");
  await page.getByTestId("qa-surface-rail-close").click();
  await page.getByTestId("qa-surface-header-sources").click();
  assert.equal(
    (await rail.boundingBox()).width,
    panelWidth,
    "panel restores the selected width",
  );
  await page.getByTestId("qa-surface-rail-close").click();
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await headerFits(), "phone header fits the viewport");
  await shot("phone");
  await checkSessionAnalytics(page, shot);
  await page.setViewportSize({ width: 1280, height: 800 });
  const email = "layout-reader@example.test";
  const readerAccount = await rpc(
    origin,
    "qaSurface/accountsRegister",
    { args: { email, password: "demo-password-two" } },
    cookie,
  );
  const setGrant = (mode) =>
    rpc(
      origin,
      "qaSurface/chatSetGrant",
      { args: { token, sessionId, email, mode } },
      cookie,
    );
  await setGrant("read");
  await byline.waitFor();
  assert.equal(
    await byline.textContent(),
    ownerName,
    "sharing adds the owner's byline to the existing prompt",
  );
  await setGrant(null);
  await byline.waitFor({ state: "detached" });
  if (withSearchSource) {
    const ordinary = page.getByTestId("qa-composer-input");
    await ordinary.fill(ordinaryPrompt);
    await page.getByTestId("qa-composer-send").click();
    await page
      .getByRole("heading", { name: demoTitle, exact: true })
      .nth(1)
      .waitFor();
    const catalog = await rpc(
      origin,
      "qaSurface/slashCatalog",
      {
        args: {
          token: readerAccount.token,
          sessionId: "qa-slash-draft:[null,false]",
        },
      },
      cookie,
    );
    assert.ok(
      !JSON.stringify(catalog).includes("search-demo-docs"),
      "another account cannot discover the project",
    );
    await page
      .getByRole("button", { name: "Добавить файл или источник" })
      .click();
    await page
      .getByRole("menuitem", { name: "Документация", exact: true })
      .click();
    const input = page.getByTestId("qa-composer-input");
    await input.fill("Вопрос после отзыва доступа");
    const { config } = await rpc(
      origin,
      "qaSurface/accessAdminSnapshot",
      { args: { token } },
      cookie,
    );
    const role = config.subroles.find(
      (candidate) => candidate.id === "demo-reader",
    );
    await rpc(
      origin,
      "qaSurface/accessUpdateSubrole",
      {
        args: {
          token,
          id: role.id,
          input: {
            ...role,
            capabilities: {
              ...role.capabilities,
              skills: role.capabilities.skills.filter(
                (name) => name !== "search-demo-docs",
              ),
            },
          },
        },
      },
      cookie,
    );
    await page.getByTestId("qa-composer-send").click();
    await composer.getByText("Источник недоступен", { exact: true }).waitFor();
    assert.equal(await input.inputValue(), "Вопрос после отзыва доступа");
    await assert.rejects(
      rpc(
        origin,
        "qaSurface/chatPrompt",
        {
          args: {
            token,
            request: {
              sessionId,
              requestId: "revoked-source-check",
              mode: "queue",
              content: [{ type: "text", text: "/search-demo-docs Вопрос" }],
            },
          },
        },
        cookie,
      ),
      /Источник поиска/,
    );
  }
  const metrics = { readingWidth, headerHeight, panelWidth, chatWidth };
  if (evidence)
    await writeFile(
      join(evidence, "layout.json"),
      JSON.stringify(metrics, null, 2),
    );
  console.log("packed QA chat layout:", metrics);
}
