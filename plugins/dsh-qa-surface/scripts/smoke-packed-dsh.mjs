import { spawn } from "node:child_process";
import {
  copyFile,
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runHistoryBrowserPass } from "./smoke-history-browser.mjs";
import { runLanPass } from "./smoke-lan.mjs";
import {
  liveModelEndpoints,
  liveModelPatch,
  observeModelRequests,
  runLiveModelSelection,
} from "./smoke-live-model-selection.mjs";
import { runUsageGuidePass } from "./smoke-usage-guide-browser.mjs";
import { runIntegrationFolderBrowserPass } from "./smoke-integration-folder-browser.mjs";
import { runFileDropBrowserPass } from "./smoke-file-drop-browser.mjs";
import { runFileWriteSettingsBrowserPass } from "./smoke-file-writes-browser.mjs";
import { runToolLoopSettingsBrowserPass } from "./smoke-tool-loop-settings-browser.mjs";
import { runSubagentModelsPass } from "./smoke-subagent-models.mjs";
import { runQuestionSoundsPass } from "./smoke-question-sounds.mjs";
import { formReaderPatch, runFormReaderPass } from "./smoke-form-reader.mjs";
import {
  installAnswerModePlugins,
  installAnswerModeQuestionPlugins,
  runAnswerModesPass,
  runAnswerModesBrowserPass,
} from "./smoke-answer-modes.mjs";
import {
  authenticateBrowser,
  bootGraph,
  freePort,
  launchToken,
  rpc,
  run,
  stopProcess,
  waitFor,
} from "./smoke-helpers.mjs";

const repo = dirname(
  fileURLToPath(new URL("../package.json", import.meta.url)),
);
const compatibility = JSON.parse(
  await readFile(new URL("../compatibility.json", import.meta.url), "utf8"),
);
const dshVersion =
  process.env.DSH_QA_SMOKE_VERSION ??
  compatibility.deepseekHarness.testedReleases.at(-1);
const withBrowser = process.argv.includes("--browser");
const usageGuideOnly = process.argv.includes("--usage-guide");
if (usageGuideOnly && !withBrowser)
  throw new Error("--usage-guide requires --browser");
const chatLayoutOnly = process.argv.includes("--chat-layout");
const reviewDockOnly = process.argv.includes("--review-dock");
if (reviewDockOnly && !withBrowser)
  throw new Error("--review-dock requires --browser");
const roleQueueSlotsOnly = process.argv.includes("--role-queue-slots");
if (roleQueueSlotsOnly && !withBrowser)
  throw new Error("--role-queue-slots requires --browser");
const maintenanceOnly = process.argv.includes("--maintenance");
if (maintenanceOnly && !withBrowser)
  throw new Error("--maintenance requires --browser");
const roleQueueSlotsOnly = process.argv.includes("--role-queue-slots");
if (roleQueueSlotsOnly && !withBrowser)
  throw new Error("--role-queue-slots requires --browser");
const fileWriteSettingsOnly = process.argv.includes("--file-write-settings");
const toolLoopSettingsOnly = process.argv.includes("--tool-loop-settings");
const discoverySettingsOnly = process.argv.includes(
  "--tool-discovery-settings",
);
const liveModelSelection = process.argv.includes("--live-model-selection");
const modelSelectionOnly =
  liveModelSelection || process.argv.includes("--model-selection");
const subagentFormsOnly = process.argv.includes("--subagent-forms");
const subagentModelsOnly =
  process.argv.includes("--subagent-models") || subagentFormsOnly;
const compareAnswerModes = process.argv.includes("--compare-answer-modes");
const answerModesOnly =
  compareAnswerModes || process.argv.includes("--answer-modes");
if (
  compareAnswerModes &&
  (!process.env.DSH_QA_BENCH_ENDPOINT ||
    !process.env.DSH_QA_BENCH_MODEL ||
    !process.env.DSH_QA_BENCH_RESULTS ||
    withBrowser)
)
  throw new Error(
    "--compare-answer-modes requires DSH_QA_BENCH_ENDPOINT, DSH_QA_BENCH_MODEL, DSH_QA_BENCH_RESULTS and API-only execution",
  );
const questionSoundsOnly = process.argv.includes("--question-sounds");
const formReaderOnly = process.argv.includes("--form-reader");
const readerModel = process.env.DSH_QA_READER_MODEL;
if (modelSelectionOnly && !withBrowser)
  throw new Error("model selection requires --browser");
if (chatLayoutOnly && !withBrowser)
  throw new Error("--chat-layout requires --browser");
const presetScopedTool = process.platform === "win32" ? "pwsh" : "bash";
const keepFailedSmoke = process.env.DSH_QA_KEEP_SMOKE === "1";
const liveModels = liveModelSelection ? await liveModelEndpoints() : undefined;
const temporaryRoot = await mkdtemp(join(tmpdir(), "dsh-qa-packed-smoke-"));
const packageDirectory = join(temporaryRoot, "package");
const supportDirectory = join(temporaryRoot, "support-packages");
const toolDirectory = join(temporaryRoot, "tool");
const dshHome = join(temporaryRoot, "home");
const workspacePath = join(temporaryRoot, "workspace");
const hostLog = [];

/**
 * A bad deployment preset must fail before SessionController.create. This is
 * the production failure mode that used to leave a dead chat behind and hide
 * the actionable reason behind the generic createSession wrapper.
 */
async function runPermissionPreflightPass({ dshBin, dshEnv, root }) {
  const patchPath = join(root, "bad-permission.patch.yml");
  await writeFile(
    patchPath,
    `- id: permission
  config:
    presets:
      read-only:
        sandbox: read-only
        approval: ask
      workspace-write:
        sandbox: workspace-write
        approval: ask
      danger-full-access:
        sandbox: danger-full-access
        approval: never
      qa-read-only:
        sandbox: read-only
        approval: never
      qa-read-only-bad:
        sandbox: read-only
        approval: ask
- id: dsh-qa-surface
  config:
    enabled: true
    session:
      agentPreset: minimal
    lockdown:
      enabled: true
      sandboxMode: read-only
      approvalPolicy: never
      permissionPreset: qa-read-only-bad
      allowSessionReset: false
      toolPolicy:
        mode: allow-list
        allow: []
`,
  );
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const log = [];
  let badHost;
  try {
    badHost = spawn(
      process.execPath,
      [
        dshBin,
        "web",
        "--patch",
        patchPath,
        "--no-open",
        "--port",
        String(port),
      ],
      {
        cwd: workspacePath,
        env: dshEnv,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      },
    );
    badHost.stdout.setEncoding("utf8").on("data", (chunk) => log.push(chunk));
    badHost.stderr.setEncoding("utf8").on("data", (chunk) => log.push(chunk));
    const token = await waitFor(
      () => launchToken(log),
      "preflight launch token",
    );
    const cookie = await authenticateBrowser(port, `127.0.0.1:${port}`, token);
    const before = await rpc(
      origin,
      "session/list",
      { args: { _request: {} } },
      cookie,
    );
    let refusal = "";
    try {
      await rpc(
        origin,
        "qaSurface/createSession",
        { args: { token: "", subroleId: null, adminPreview: false } },
        cookie,
      );
    } catch (error) {
      refusal = String(error);
    }
    if (!refusal.includes("(reason: permission-preset)")) {
      throw new Error(
        `permission preflight did not preserve its reason: ${refusal || "request succeeded"}`,
      );
    }
    const after = await rpc(
      origin,
      "session/list",
      { args: { _request: {} } },
      cookie,
    );
    if (after.items.length !== before.items.length) {
      throw new Error(
        `permission preflight created a dead Host session: before=${before.items.length} after=${after.items.length}`,
      );
    }
    console.log("packed DSH QA smoke: permission preflight refusal passed");
  } catch (error) {
    hostLog.push(...log);
    throw error;
  } finally {
    await stopProcess(badHost);
  }
}

/** Browser E2E pass over the loopback host with a locked-down QA config. */
async function runBrowserPass({
  origin,
  authenticatedUrl,
  cookie,
  presetScopedTool: scopedTool,
}) {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({
      viewport: { width: 375, height: 720 },
    });
    const page = await context.newPage();
    const incompatibleSession = await rpc(
      origin,
      "session/create",
      { args: { request: { agentPreset: "standard" } } },
      cookie,
    );
    await page.addInitScript(
      ({ key, marker, sessionId }) => {
        if (globalThis.sessionStorage.getItem(marker) === "1") return;
        globalThis.localStorage.setItem(key, sessionId);
        globalThis.sessionStorage.setItem(marker, "1");
      },
      {
        key: "dsh-qa-surface.session:v1:/qa:session",
        marker: "dsh-qa-packed-smoke:seeded-incompatible-session",
        sessionId: incompatibleSession.sessionId,
      },
    );
    const errors = [];
    const apiRequests = [];
    const policyResponses = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    page.on("request", (request) => {
      if (request.url().includes("/api/")) apiRequests.push(request.url());
    });
    page.on("response", (response) => {
      if (response.url().includes("/api/qaSurface/secureSession")) {
        void response
          .text()
          .then((body) => policyResponses.push(`${response.status()}: ${body}`))
          .catch((error) =>
            policyResponses.push(`read failed: ${String(error)}`),
          );
      }
    });
    await page.goto(authenticatedUrl);
    await page.goto(`${origin}/qa`);
    try {
      await page.locator("main.dsh-qa-surface").waitFor({ timeout: 30_000 });
    } catch (error) {
      // The surface never mounted: the browser console is the only place the
      // reason exists, so it travels with the failure instead of behind it.
      throw new Error(
        [
          `the QA surface did not mount: ${String(error)}`,
          `console: ${errors.join(" | ") || "(nothing)"}`,
        ].join("\n"),
        { cause: error },
      );
    }
    await runUsageGuidePass(
      page,
      usageGuideOnly ? { origin, cookie } : undefined,
    );
    if (usageGuideOnly) return;
    const qaUrl = new URL(page.url());
    if (qaUrl.pathname !== "/qa" || qaUrl.search !== "") {
      throw new Error(`QA navigation was not restored: ${qaUrl.href}`);
    }
    await page.waitForFunction(async () => {
      const manifest = globalThis.document.querySelector(
        'link[rel="manifest"]',
      );
      const worker =
        await globalThis.navigator.serviceWorker.getRegistration("/qa");
      return (
        new URL(manifest?.href ?? globalThis.location.href).pathname ===
          "/qa/_pwa/manifest.webmanifest" &&
        worker?.active?.scriptURL.endsWith("/qa/_pwa/service-worker.js")
      );
    });
    const viewport = await page
      .locator("main.dsh-qa-surface")
      .evaluate((node) => {
        const rect = node.getBoundingClientRect();
        return {
          x: rect.x,
          y: rect.y,
          width: rect.width,
          height: rect.height,
          viewportWidth: globalThis.innerWidth,
          viewportHeight: globalThis.innerHeight,
          background: globalThis.getComputedStyle(node).backgroundColor,
        };
      });
    if (
      viewport.x !== 0 ||
      viewport.y !== 0 ||
      viewport.width !== viewport.viewportWidth ||
      viewport.height !== viewport.viewportHeight ||
      viewport.background === "rgba(0, 0, 0, 0)"
    ) {
      throw new Error(
        `QA overlay does not cover the viewport: ${JSON.stringify(viewport)}`,
      );
    }
    // The header shows no branding fallback anymore; the empty chat is
    // identified by its welcome heading instead.
    await page
      .getByRole("heading", { name: "Чем могу помочь?", exact: true })
      .waitFor();
    // The slash-command palette gives the textarea a combobox role. Locate it
    // by its stable accessible label so this smoke covers both palette states.
    const prompt = page.getByLabel("Задать вопрос", { exact: true });
    try {
      await prompt.waitFor();
    } catch (error) {
      const composer = await page
        .locator(".dsh-qa-composer-slot")
        .evaluate((node) => ({
          hidden: node.hidden,
          text: node.textContent,
          html: node.innerHTML.slice(0, 1_000),
        }));
      throw new Error(
        `QA composer was unavailable: ${JSON.stringify(composer)}; console=${errors.join(" | ") || "(nothing)"}`,
        { cause: error },
      );
    }
    const send = page.getByRole("button", { name: "Отправить", exact: true });
    await send.waitFor();
    const compatibility = page.locator(".dsh-qa-compatibility");
    await compatibility.waitFor({ timeout: 15_000 });
    if (await prompt.isEnabled()) {
      throw new Error("historical incompatible Session left Send enabled");
    }
    if (
      !(await compatibility.innerText()).includes("открыт только для чтения")
    ) {
      throw new Error("historical Session did not explain compatibility mode");
    }
    const historicalSession = await page.evaluate(() =>
      globalThis.localStorage.getItem("dsh-qa-surface.session:v1:/qa:session"),
    );
    if (historicalSession !== incompatibleSession.sessionId) {
      throw new Error(
        `historical incompatible Session was silently replaced: persisted=${JSON.stringify(historicalSession)} incompatible=${JSON.stringify(incompatibleSession.sessionId)}`,
      );
    }
    // Create an attested blank fixture through QA's real admission, then
    // restore it. A draft now materializes only on Send, which this model-less
    // rig cannot exercise; attachment staging alone must not create a chat.
    // The incompatible history remains on the Host.
    await page.evaluate(() =>
      globalThis.localStorage.removeItem(
        "dsh-qa-surface.session:v1:/qa:session",
      ),
    );
    const attestedSession = await rpc(
      origin,
      "qaSurface/createSession",
      {
        args: { token: "", subroleId: null, adminPreview: false },
      },
      cookie,
    );
    await page.evaluate(
      (sessionId) =>
        globalThis.localStorage.setItem(
          "dsh-qa-surface.session:v1:/qa:session",
          sessionId,
        ),
      attestedSession,
    );
    await page.reload();
    await page.locator("main.dsh-qa-surface").waitFor({ timeout: 30_000 });
    await page
      .getByRole("heading", { name: "Чем могу помочь?", exact: true })
      .waitFor();
    try {
      await waitFor(
        () => prompt.isEnabled(),
        "locked QA policy attestation",
        15_000,
      );
    } catch (error) {
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      const alerts = await page.getByRole("alert").allTextContents();
      const surfaceText = await page.locator("main.dsh-qa-surface").innerText();
      const phase = await page
        .locator("main.dsh-qa-surface")
        .getAttribute("data-phase");
      const persistedSession = await page.evaluate(() =>
        globalThis.localStorage.getItem(
          "dsh-qa-surface.session:v1:/qa:session",
        ),
      );
      const hostSessions = await rpc(
        origin,
        "session/list",
        { args: { _request: {} } },
        cookie,
      );
      throw new Error(
        `locked QA policy did not attest; phase=${phase} session=${JSON.stringify(persistedSession)} alerts=${JSON.stringify(alerts)} surface=${JSON.stringify(surfaceText)} hostSessions=${hostSessions.items.length} policyResponses=${JSON.stringify(policyResponses)} apiRequests=${JSON.stringify(apiRequests)} browserErrors=${JSON.stringify(errors)}`,
        { cause: error },
      );
    }
    if (await page.getByRole("button", { name: "Новый чат" }).count()) {
      throw new Error("locked QA surface exposed session reset");
    }
    if (answerModesOnly) {
      await deferModelSetup();
      await runAnswerModesBrowserPass(
        page,
        join(repo, "..", "..", ".private", "qa-answer-mode-evidence"),
      );
      if (errors.length)
        throw new Error(`browser errors:\n${errors.join("\n")}`);
      return;
    }
    // Attachments in the real composer: a long paste becomes a file card
    // instead of filling the field, the picker takes a text file, and a card
    // can be removed again. The send itself is deliberately not exercised —
    // this rig has no model — so the prompt wire path stays covered by the
    // unit tests and the Host's own admission.
    const pastedLines = 300;
    await page.evaluate((lines) => {
      const box = globalThis.document.querySelector("#dsh-qa-prompt");
      if (!(box instanceof globalThis.HTMLTextAreaElement)) {
        throw new Error("composer textarea is missing");
      }
      const data = new globalThis.DataTransfer();
      data.setData(
        "text/plain",
        Array.from({ length: lines }, (_, index) => `line ${index}`).join("\n"),
      );
      // React reads `clipboardData` off the native event, and the plain Event
      // constructor is the portable way to hand it a DataTransfer.
      const event = new globalThis.Event("paste", {
        bubbles: true,
        cancelable: true,
      });
      Object.defineProperty(event, "clipboardData", { value: data });
      box.dispatchEvent(event);
    }, pastedLines);
    const fileNames = page.locator(
      ".dsh-qa-composer__files .dsh-qa-file__name",
    );
    await fileNames.first().waitFor({ timeout: 10_000 });
    const pastedName = await fileNames.first().textContent();
    if (pastedName !== `Вставленный текст (${String(pastedLines)} строк).txt`) {
      throw new Error(`pasted text was not converted: ${String(pastedName)}`);
    }
    if ((await prompt.inputValue()) !== "") {
      throw new Error("a converted paste leaked into the input field");
    }
    await page.setInputFiles("main.dsh-qa-surface input[type='file']", {
      name: "spec.md",
      mimeType: "text/markdown",
      buffer: Buffer.from("# Спека\n\nТребования.\n"),
    });
    const pickerOutcome = await fileNames
      .nth(1)
      .waitFor({ timeout: 10_000 })
      .then(() => "attached")
      .catch(async () => {
        const composer = await page
          .locator(".dsh-qa-composer")
          .innerHTML()
          .catch(() => "<missing>");
        const inputs = await page
          .locator("main.dsh-qa-surface input[type='file']")
          .count();
        const alerts = await page.getByRole("alert").allTextContents();
        throw new Error(
          `the picker did not attach a text file: inputs=${String(inputs)} alerts=${JSON.stringify(alerts)} composer=${composer}`,
        );
      });
    if (pickerOutcome !== "attached") {
      throw new Error("the picker did not attach a text file");
    }
    if ((await fileNames.nth(1).textContent()) !== "spec.md") {
      throw new Error("the picker did not attach a text file");
    }
    // Provider readiness may complete onboarding without a credential dialog.
    // Defer a seated step, then prove that the actual composer is actionable.
    async function deferModelSetup() {
      const dialog = page.getByRole("dialog", {
        name: "Add an API key to get started",
        exact: true,
      });
      // Hosts with account onboarding first offer the API-key route. Follow
      // that local choice before exercising the same credential deferral.
      const signIn = page.getByRole("dialog", {
        name: "Get started",
        exact: true,
      });
      if (await signIn.isVisible()) {
        await signIn
          .getByRole("button", { name: "Add API Key", exact: true })
          .click();
      }
      if (await dialog.isVisible()) {
        await dialog
          .getByRole("button", { name: "Configure later", exact: true })
          .click();
        await dialog.waitFor({ state: "hidden" });
      }
      // A different modal or an inert composer must still fail the smoke;
      // absence of the optional credential step is not enough to pass.
      await prompt.click({ trial: true, timeout: 15_000 });
    }
    await deferModelSetup();
    await runFileDropBrowserPass(page);
    // Exercise the real packed form poller even before any draft exists. A
    // domain refusal stays HTTP 200, so this also proves it is unwrapped.
    const formRoute = "**/api/qaSurface/listForms";
    await page.route(formRoute, async (route) => {
      const response = await route.fetch();
      const envelope = await response.json();
      envelope.result = {
        ok: true,
        value: {
          ok: false,
          error: { code: "INTERACTION_UNAVAILABLE", message: "Smoke refusal" },
        },
      };
      await route.fulfill({ response, json: envelope });
    });
    const formRetry = page.getByRole("button", {
      name: "Повторить загрузку форм",
      exact: true,
    });
    await formRetry.waitFor({ timeout: 10_000 });
    await page.unroute(formRoute);
    await formRetry.click();
    await formRetry.waitFor({ state: "detached" });
    console.log("packed QA forms: owner poll refusal and recovery passed");
    await page.getByRole("button", { name: "Убрать spec.md" }).click();
    await waitFor(
      async () => (await fileNames.count()) === 1,
      "attachment removal",
      10_000,
    );
    await page
      .getByRole("button", { name: /Убрать Вставленный текст/u })
      .click();
    await waitFor(
      async () => (await fileNames.count()) === 0,
      "attachment removal",
      10_000,
    );
    await waitFor(
      () =>
        page.evaluate(() =>
          globalThis.localStorage.getItem(
            "dsh-qa-surface.session:v1:/qa:session",
          ),
        ),
      "QA session persistence",
    );
    const sessions = await rpc(
      origin,
      "session/list",
      { args: { _request: {} } },
      cookie,
    );
    const persistedSession = await page.evaluate(() =>
      globalThis.localStorage.getItem("dsh-qa-surface.session:v1:/qa:session"),
    );
    if (persistedSession === incompatibleSession.sessionId) {
      throw new Error(
        `QA route did not replace its incompatible persisted Session with a listed Session: sessions=${sessions.items.length} persisted=${JSON.stringify(persistedSession)} incompatible=${JSON.stringify(incompatibleSession.sessionId)}`,
      );
    }
    const repeatedProof = await rpc(
      origin,
      "qaSurface/secureSession",
      { args: { token: "", sessionId: persistedSession } },
      cookie,
    );
    if (
      repeatedProof.sessionId !== persistedSession ||
      JSON.stringify(repeatedProof.toolAllowList) !==
        JSON.stringify([scopedTool])
    ) {
      throw new Error(
        `repeat policy attestation did not preserve preset-scoped tools: ${JSON.stringify(repeatedProof)}`,
      );
    }
    await page.goto(origin);
    await page.locator("main.dsh-qa-surface").waitFor({ state: "detached" });
    if (
      await page.evaluate(() => globalThis.document.body.dataset.dshQaSurface)
    ) {
      throw new Error("leaving /qa did not restore the document marker");
    }
    await page.goto(`${origin}/qa/child`);
    await page.locator("main.dsh-qa-surface").waitFor();
    if (new URL(page.url()).pathname !== "/qa/child") {
      throw new Error(`child QA navigation was not restored: ${page.url()}`);
    }
    await deferModelSetup();
    // The palette the surface carries for itself. The Host's own Appearance row
    // lives in the settings this overlay suppresses, so every one of the three
    // preferences has to reach the Host token sheet from `/qa` alone — proven
    // by the colours the surface ends up painting, not by the click.
    const palette = page.getByRole("group", { name: "Тема оформления" });
    const openAppearance = () =>
      page.getByTestId("qa-surface-header-settings").click();
    const closeAppearance = () =>
      page.getByRole("button", { name: "Закрыть настройки" }).click();
    await openAppearance();
    await palette.waitFor({ timeout: 15_000 });
    const themeStorageKey = "dsh-qa-surface.session:v1:/qa:theme";
    const paintedPalette = () =>
      page.locator("main.dsh-qa-surface").evaluate((node) => ({
        background: globalThis.getComputedStyle(node).backgroundColor,
        foreground: globalThis.getComputedStyle(node).color,
        darkPalette:
          globalThis.document.body.hasAttribute("data-ds-dark-theme"),
        scheme: globalThis.document.documentElement.style.colorScheme,
      }));
    const pressedPalette = async () => {
      const pressed = [];
      for (const label of ["Светлая тема", "Тёмная тема", "Системная тема"]) {
        if (
          await palette
            .getByRole("button", { name: label, pressed: true })
            .count()
        )
          pressed.push(label);
      }
      return pressed;
    };
    /**
     * The chosen cube has to look chosen. A `var(--dsw-alias-*)` the Host sheet
     * never declares is not an error: the browser drops that one declaration at
     * computed-value time and writes nothing to the console, so the control
     * would keep working while quietly losing the only thing that tells a
     * visitor which theme is on. No DOM assertion can invent that — it has to be
     * measured off the painted cube.
     */
    const cubeColours = () =>
      palette.evaluate((group) => {
        const paint = (cube) => {
          const style = globalThis.getComputedStyle(cube);
          return `${style.backgroundColor}|${style.color}`;
        };
        const cubes = [...group.querySelectorAll("button")];
        const chosen = cubes.find(
          (cube) => cube.getAttribute("aria-pressed") === "true",
        );
        const resting = cubes.find(
          (cube) => cube.getAttribute("aria-pressed") !== "true",
        );
        return chosen && resting
          ? { chosen: paint(chosen), resting: paint(resting) }
          : null;
      });
    const expectChosenThemeIsVisible = async (where) => {
      const cubes = await cubeColours();
      if (!cubes || cubes.chosen === cubes.resting) {
        throw new Error(
          `the chosen theme is not painted on its own cube ${where}: ${JSON.stringify(cubes)}`,
        );
      }
    };
    /**
     * The palette reaches the document from an effect, after React processed
     * the click (or after the OS answered), so the pass waits for the body
     * attribute to agree before it measures colours — otherwise the assertion
     * races the repaint and reports a stale document.
     */
    const awaitPalette = async (dark) => {
      await page.waitForFunction(
        (expected) =>
          globalThis.document.body.hasAttribute("data-ds-dark-theme") ===
          expected,
        dark,
        { timeout: 10_000 },
      );
      return paintedPalette();
    };
    const choosePalette = async (label, dark) => {
      await palette.getByRole("button", { name: label }).click();
      return awaitPalette(dark);
    };
    // Nobody has touched the control yet, so the stand must still be wearing
    // the palette the Host booted it in: the surface writes nothing until this
    // browser chooses, and the control reports the palette on screen rather
    // than a preference nobody picked.
    const booted = await paintedPalette();
    if (
      (await page.evaluate(
        (key) => globalThis.localStorage.getItem(key),
        themeStorageKey,
      )) !== null ||
      (await pressedPalette()).join() !==
        (booted.darkPalette ? "Тёмная тема" : "Светлая тема")
    ) {
      throw new Error(
        `an untouched stand was repainted by the surface: ${JSON.stringify(booted)}`,
      );
    }
    await page.emulateMedia({ colorScheme: "light" });
    const lightPalette = await choosePalette("Светлая тема", false);
    await expectChosenThemeIsVisible("under the light palette");
    const darkPalette = await choosePalette("Тёмная тема", true);
    await expectChosenThemeIsVisible("under the dark palette");
    if (lightPalette.darkPalette || !darkPalette.darkPalette) {
      throw new Error(
        `the palette control did not reach the token sheet: light=${JSON.stringify(lightPalette)} dark=${JSON.stringify(darkPalette)}`,
      );
    }
    if (
      lightPalette.background === darkPalette.background ||
      lightPalette.foreground === darkPalette.foreground
    ) {
      throw new Error(
        `light and dark painted the same colours: ${JSON.stringify({ lightPalette, darkPalette })}`,
      );
    }
    // `system` owns no colours of its own: it answers the OS, both ways, and it
    // stays the pressed cube while the OS decides which palette that is.
    const systemLight = await choosePalette("Системная тема", false);
    if (
      systemLight.darkPalette ||
      systemLight.background !== lightPalette.background ||
      (await pressedPalette()).join() !== "Системная тема"
    ) {
      throw new Error(
        `the system palette ignored a light OS: ${JSON.stringify(systemLight)}`,
      );
    }
    await expectChosenThemeIsVisible(
      "under a system palette the OS answers light",
    );
    await page.emulateMedia({ colorScheme: "dark" });
    const systemDark = await awaitPalette(true);
    if (
      !systemDark.darkPalette ||
      systemDark.background !== darkPalette.background ||
      (await pressedPalette()).join() !== "Системная тема"
    ) {
      throw new Error(
        `the system palette did not follow the OS into dark: ${JSON.stringify(systemDark)}`,
      );
    }
    // The choice is this browser's, so a reload paints it before anyone
    // touches the control — against an emulated dark OS with a stored
    // preference, which is the answer the Host's own choice cannot produce.
    await choosePalette("Светлая тема", false);
    await page.reload();
    await page.locator("main.dsh-qa-surface").waitFor({ timeout: 30_000 });
    await deferModelSetup();
    await openAppearance();
    const reloaded = await awaitPalette(false);
    if (
      reloaded.darkPalette ||
      reloaded.background !== lightPalette.background ||
      (await pressedPalette()).join() !== "Светлая тема"
    ) {
      throw new Error(
        `the palette choice did not survive the reload: ${JSON.stringify(reloaded)}`,
      );
    }
    await expectChosenThemeIsVisible("after the reload");
    await closeAppearance();
    await runHistoryBrowserPass({
      page,
      choosePalette: async (label, dark) => {
        await openAppearance();
        await choosePalette(label, dark);
        await closeAppearance();
      },
    });
    // The Host booted this document under a dark OS; QA restored the stored
    // light choice above. Leaving the route must return that borrowed native
    // palette, which is visibly different from the browser's QA preference.
    // Keep the OS stable so an independent Host repaint does not race cleanup.
    await page.evaluate(() => {
      globalThis.history.pushState(null, "", "/");
    });
    await page
      .locator("main.dsh-qa-surface")
      .waitFor({ state: "detached", timeout: 10_000 });
    const handedBack = await page.evaluate(() => ({
      darkPalette: globalThis.document.body.hasAttribute("data-ds-dark-theme"),
      scheme: globalThis.document.documentElement.style.colorScheme,
    }));
    if (!handedBack.darkPalette || handedBack.scheme !== "dark") {
      throw new Error(
        `leaving /qa did not hand the harness palette back: ${JSON.stringify(handedBack)}`,
      );
    }
    await page.evaluate((key) => {
      globalThis.localStorage.removeItem(key);
    }, themeStorageKey);
    await page.emulateMedia({ colorScheme: null });
    if (errors.length > 0)
      throw new Error(`browser errors:\n${errors.join("\n")}`);
  } finally {
    await browser.close().catch(() => undefined);
  }
}

let completed = false;
let host;
let modelObserver;
try {
  await Promise.all([
    mkdir(packageDirectory, { recursive: true }),
    mkdir(supportDirectory, { recursive: true }),
    mkdir(toolDirectory, { recursive: true }),
    mkdir(dshHome, { recursive: true }),
    mkdir(workspacePath, { recursive: true }),
  ]);
  await writeFile(join(toolDirectory, "package.json"), '{"private":true}\n');
  await writeFile(
    join(toolDirectory, "pnpm-workspace.yaml"),
    'packages:\n  - .\nminimumReleaseAgeExclude:\n  - "@deepseek-ai/*"\nallowBuilds:\n  "@deepseek-ai/dsh-subprocess-local": true\n  "@google/genai": true\n  koffi: true\n  "node-pty": true\n  protobufjs: true\n',
  );
  const qaTarball = process.env.DSH_QA_SMOKE_TARBALL;
  if (qaTarball)
    await copyFile(qaTarball, join(packageDirectory, basename(qaTarball)));
  else
    await run("pnpm", ["pack", "--pack-destination", packageDirectory], {
      cwd: repo,
    });
  const tarballs = (await readdir(packageDirectory)).filter((name) =>
    name.endsWith(".tgz"),
  );
  if (tarballs.length !== 1)
    throw new Error("pack did not produce exactly one tarball");
  const supportTarball = process.env.DSH_QA_SMOKE_PLUGIN_KIT_TARBALL;
  if (supportTarball)
    await copyFile(supportTarball, join(supportDirectory, basename(supportTarball)));
  else
    await run("pnpm", ["pack", "--pack-destination", supportDirectory], {
      cwd: join(repo, "..", "..", "packages", "plugin-kit"),
    });
  const supportTarballs = (await readdir(supportDirectory)).filter((name) =>
    name.endsWith(".tgz"),
  );
  if (supportTarballs.length !== 1)
    throw new Error("support pack did not produce exactly one tarball");
  await run(
    "pnpm",
    ["add", "--ignore-scripts", `@deepseek-ai/dsh@${dshVersion}`],
    {
      cwd: toolDirectory,
    },
  );
  const dshBin = join(
    toolDirectory,
    "node_modules",
    "@deepseek-ai",
    "dsh",
    "lib",
    "bin.js",
  );
  if (!(await stat(dshBin)).isFile()) throw new Error("DSH binary is missing");
  const dshEnv = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(
        ([name]) =>
          !(
            formReaderOnly ||
            modelSelectionOnly ||
            usageGuideOnly ||
            subagentModelsOnly ||
            toolLoopSettingsOnly ||
            answerModesOnly ||
            reviewDockOnly ||
            roleQueueSlotsOnly ||
            maintenanceOnly
          ) || !/_API_KEY$/u.test(name),
      ),
    ),
    DSH_HOME: dshHome,
    ...(formReaderOnly && { DSH_QA_READER_KEY: "local-reader-fixture" }),
    ...(liveModels && { QA_MODEL_FIXTURE_KEY: "local-model-fixture" }),
  };
  const profileWorkspacePath = join(dshHome, "profiles", "web", "pnpm-workspace.yaml");
  const supportSpec = `file:${join(supportDirectory, supportTarballs[0]).replaceAll("\\", "/")}`;
  const releaseDependencies = process.env.DSH_QA_SMOKE_DEPENDENCIES;
  if (releaseDependencies) {
    await run(process.execPath, [dshBin, "plugin", "--profile", "web", "list", "--depth", "0"], {
      cwd: workspacePath,
      env: dshEnv,
    });
    const workspace = await readFile(profileWorkspacePath, "utf8");
    const overrides = [`  "@yadsh/dsh-plugin-kit": ${JSON.stringify(supportSpec)}`];
    for (const [name, version] of [["dsh-audit-core", "0.1.4"], ["dsh-audit-ui", "0.1.5"], ["dsh-documents", "0.9.4"]]) {
      const archive = join(releaseDependencies, `yadsh-${name}-${version}.tgz`);
      if (!(await stat(archive)).isFile()) throw new Error(`Missing archive for ${name}`);
      overrides.push(`  "@yadsh/${name}": ${JSON.stringify(`file:${archive.replaceAll("\\", "/")}`)}`);
    }
    await writeFile(profileWorkspacePath, `${workspace.trimEnd()}\n\noverrides:\n${overrides.join("\n")}\n`);
  }
  await run(
    process.execPath,
    [
      dshBin,
      "plugin",
      "--profile",
      "web",
      "add",
      join(packageDirectory, tarballs[0]),
    ],
    {
      cwd: workspacePath,
      env: dshEnv,
    },
  );
  // This disposable profile writes its complete patch before boot and never
  // mutates it while DSH is running. Startup reload avoids making the packed
  // browser gate depend on the platform's optional Cordis HMR service.
  const profileManifestPath = join(dshHome, "profiles", "web", "package.json");
  const profileManifest = JSON.parse(
    await readFile(profileManifestPath, "utf8"),
  );
  profileManifest.dsh.profile.patchReload = "startup";
  await writeFile(
    profileManifestPath,
    `${JSON.stringify(profileManifest, null, 2)}\n`,
  );
  // The source catalog ships with this wave; the current registry kit predates
  // it. Use the packed local dependency, including under pnpm 11, which ignores
  // the package.json pnpm.overrides field.
  if (!releaseDependencies) {
    const profileWorkspace = await readFile(profileWorkspacePath, "utf8");
    await writeFile(
      profileWorkspacePath,
      `${profileWorkspace}\noverrides:\n  "@yadsh/dsh-plugin-kit": ${JSON.stringify(supportSpec)}\n`,
    );
  }
  await run("pnpm", ["install", "--ignore-scripts", "--no-frozen-lockfile"], {
    cwd: join(dshHome, "profiles", "web"),
  });
  const installedKit = JSON.parse(
    await readFile(
      join(
        dshHome,
        "profiles",
        "web",
        "node_modules",
        "@yadsh",
        "dsh-plugin-kit",
        "package.json",
      ),
      "utf8",
    ),
  );
  if (!installedKit.exports?.["./code-sources"])
    throw new Error("packed profile did not install the local code-source kit");
  await writeFile(
    join(dshHome, "profiles", "web", "cordis.patch.yml"),
    `- id: permission
  config:
    presets:
      read-only:
        sandbox: read-only
        approval: ask
      workspace-write:
        sandbox: workspace-write
        approval: ask
      danger-full-access:
        sandbox: danger-full-access
        approval: never
      qa-read-only:
        sandbox: read-only
        approval: never
        name: QA Read Only
        description: No filesystem mutations and no permission escalation.
- id: dsh-qa-surface
  config:
    enabled: true
    route:
      path: /qa
      matchChildren: true
    session:
      agentPreset: minimal
    ${questionSoundsOnly ? "interaction: { questions: interactive }" : ""}
    ui:
      showReset: false
      showSessionList: true
    forms:
      enabled: true
    lockdown:
      enabled: true
      sandboxMode: read-only
      approvalPolicy: never
      permissionPreset: qa-read-only
      allowSessionReset: false
      toolPolicy:
        mode: allow-list
        # The minimal preset contributes its shell through an ancestor scope. Keeping
        # this non-empty catches a regression where the first attestation
        # accidentally restricts the session to global-only tools and makes
        # every later attestation fail with unknown-tools.
        allow:
          - ${presetScopedTool}
`,
  );
  const composed = await run(
    process.execPath,
    [dshBin, "--profile", "web", "--dump-config"],
    {
      cwd: workspacePath,
      env: dshEnv,
    },
  );
  if (!composed.stdout.includes("dsh-qa-surface"))
    throw new Error("plugin is absent from web profile");

  await runPermissionPreflightPass({
    dshBin,
    dshEnv,
    root: temporaryRoot,
  });

  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  async function startWeb(extraArgs = []) {
    host = spawn(
      process.execPath,
      [dshBin, "web", ...extraArgs, "--no-open", "--port", String(port)],
      {
        cwd: workspacePath,
        env: dshEnv,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      },
    );
    host.stdout.setEncoding("utf8").on("data", (chunk) => hostLog.push(chunk));
    host.stderr.setEncoding("utf8").on("data", (chunk) => hostLog.push(chunk));
    const token = await waitFor(() => launchToken(hostLog), "DSH launch token");
    const cookie = await authenticateBrowser(port, `127.0.0.1:${port}`, token);
    return { token, cookie };
  }
  let { token, cookie } = await startWeb();
  if (formReaderOnly || liveModels) {
    const registered = await rpc(
      origin,
      "workspace/create",
      { args: { request: { path: workspacePath } } },
      cookie,
    );
    const patch = join(temporaryRoot, "local-model.patch.yml");
    if (liveModels) modelObserver = await observeModelRequests(liveModels);
    await writeFile(
      patch,
      liveModels
        ? liveModelPatch(modelObserver.models, registered.workspace.workspaceId)
        : formReaderPatch(
            process.env.DSH_QA_READER_URL,
            readerModel,
            registered.workspace.workspaceId,
          ),
    );
    await stopProcess(host);
    hostLog.length = 0;
    ({ token, cookie } = await startWeb(["--patch", patch]));
  }
  await waitFor(
    async () =>
      (
        await fetch(origin, {
          headers: { cookie },
        })
      ).ok,
    "DSH host",
  );
  const qaDocument = await fetch(`${origin}/qa`, {
    headers: { accept: "text/html", cookie },
  });
  const qaHtml = await qaDocument.text();
  if (
    !qaDocument.ok ||
    !qaDocument.headers.get("content-type")?.includes("text/html") ||
    !/<(?:!doctype\s+html|html[\s>])/iu.test(qaHtml)
  ) {
    throw new Error(
      `/qa did not return the normal DSH SPA document: status=${qaDocument.status} content-type=${qaDocument.headers.get("content-type")} body=${JSON.stringify(qaHtml.slice(0, 300))}`,
    );
  }
  const pwaManifest = await fetch(`${origin}/qa/_pwa/manifest.webmanifest`);
  const manifestType = pwaManifest.headers.get("content-type");
  const hasPwaBootstrap = qaHtml.includes('src="/qa/_pwa/bootstrap.js"');
  if (
    !pwaManifest.ok ||
    !manifestType?.includes("application/manifest+json") ||
    (await pwaManifest.json()).start_url !== "/qa" ||
    !hasPwaBootstrap
  ) {
    throw new Error(
      `The packed QA launch entry is missing: manifest status=${pwaManifest.status} type=${manifestType} bootstrap=${hasPwaBootstrap}`,
    );
  }
  const graph = bootGraph(qaHtml);
  const packageName = "@yadsh/dsh-qa-surface";
  const packageEntry = graph.entries.find((entry) => entry.id === packageName);
  const batch = graph.batches.find((candidate) =>
    candidate.entries.includes(packageName),
  );
  if (packageEntry === undefined || batch === undefined) {
    throw new Error("packed QA client was absent from the DSH client graph");
  }
  let bundleResponse = await fetch(
    `${origin}/plugins/${packageName}/client.js`,
    {
      headers: { cookie },
    },
  );
  // Hosts serving revisioned combinations expose only the exact URLs from
  // their boot graph. A missing individual endpoint can use that advertised
  // batch, while every other refusal still fails the check below.
  if (bundleResponse.status === 404) {
    bundleResponse = await fetch(new URL(batch.url, `${origin}/`), {
      headers: { cookie },
    });
  }
  const bundle = await bundleResponse.text();
  // The packed client is minified; whitespace and quote style are not part of
  // the loader contract. Assert the complete scoped registration itself.
  if (
    !bundleResponse.ok ||
    !/window\.__ModuleLoader__\.load\(\{\s*id:\s*["'`]@yadsh\/dsh-qa-surface["'`]/u.test(
      bundle,
    )
  ) {
    throw new Error(
      `scoped client bundle was not served with its full module id: ${bundleResponse.status} ${bundle.slice(0, 300)}`,
    );
  }
  // The composer stages attached files through this deployment's upload
  // service; a profile without the package would silently leave attachments
  // unroutable, so the roster fact is asserted with the graph in hand.
  const uploadPackage = "@deepseek-ai/dsh-client-file-upload";
  if (!graph.entries.some((entry) => entry.id === uploadPackage)) {
    throw new Error(
      `the deployment does not serve ${uploadPackage}, so file attachments cannot stage`,
    );
  }

  const fullBrowser =
    withBrowser &&
    !formReaderOnly &&
    !usageGuideOnly &&
    !modelSelectionOnly &&
    !chatLayoutOnly &&
    !toolLoopSettingsOnly &&
    !answerModesOnly &&
    !reviewDockOnly &&
    !roleQueueSlotsOnly &&
    !maintenanceOnly;
  if (
    !formReaderOnly &&
    !usageGuideOnly &&
    !modelSelectionOnly &&
    !subagentModelsOnly &&
    !chatLayoutOnly &&
    !reviewDockOnly &&
    !roleQueueSlotsOnly &&
    !maintenanceOnly &&
    !roleQueueSlotsOnly &&
    !answerModesOnly &&
    !discoverySettingsOnly &&
    !toolLoopSettingsOnly &&
    !questionSoundsOnly
  )
    await runLanPass({
      dshBin,
      dshEnv,
      workspacePath,
      profilePath: dirname(profileManifestPath),
      hostLog,
    });
  if (formReaderOnly)
    await runFormReaderPass({ origin, cookie, model: readerModel });
  if (questionSoundsOnly)
    await runQuestionSoundsPass({
      origin,
      cookie,
      authenticatedUrl: `${origin}/?token=${encodeURIComponent(token)}`,
    });
  if (discoverySettingsOnly || fileWriteSettingsOnly || fullBrowser)
    await runFileWriteSettingsBrowserPass({
      origin,
      authenticatedUrl: `${origin}/?token=${encodeURIComponent(token)}`,
      cookie,
      discoveryOnly: discoverySettingsOnly,
      evidenceDirectory:
        process.env.DSH_QA_FILE_WRITE_EVIDENCE ??
        join(temporaryRoot, "file-write-evidence"),
    });
  if (toolLoopSettingsOnly || fullBrowser)
    await runToolLoopSettingsBrowserPass({
      origin,
      authenticatedUrl: `${origin}/?token=${encodeURIComponent(token)}`,
      cookie,
    });
  if (liveModels) {
    await runLiveModelSelection({
      models: liveModels,
      beginTurn: modelObserver.beginTurn,
      origin,
      cookie,
      authenticatedUrl: `${origin}/?token=${encodeURIComponent(token)}`,
    });
  } else if (withBrowser && !toolLoopSettingsOnly) {
    const sourceWorkspace = chatLayoutOnly
      ? (
          await rpc(
            origin,
            "workspace/create",
            { args: { request: { path: workspacePath } } },
            cookie,
          )
        ).workspace.workspaceId
      : undefined;
    if (fullBrowser || answerModesOnly || usageGuideOnly)
      await runBrowserPass({
        origin,
        authenticatedUrl: `${origin}/?token=${encodeURIComponent(token)}`,
        cookie,
        presetScopedTool,
      });
    // The account/form round owns this same home next. Close the first Host
    // before seeding its durable fixture: there must be only one writer.
    if (!answerModesOnly) {
      await stopProcess(host);
      host = undefined;
    }
    if (reviewDockOnly) {
      const gateDir = join(temporaryRoot, "review-gate");
      await mkdir(gateDir);
      await run("pnpm", ["pack", "--pack-destination", gateDir], {
        cwd: join(repo, "../dsh-answer-review-gate"),
      });
      const [gate] = await readdir(gateDir);
      await run(
        process.execPath,
        [dshBin, "plugin", "--profile", "web", "add", join(gateDir, gate)],
        { cwd: workspacePath, env: dshEnv },
      );
    }
    if (!answerModesOnly && !usageGuideOnly)
      await runIntegrationFolderBrowserPass({
        modelSelection: modelSelectionOnly,
        chatLayoutOnly,
        sourceWorkspace,
        reviewDockOnly,
        roleQueueSlotsOnly,
        maintenanceOnly,
        roleQueueSlotsOnly,
        dshBin,
        dshEnv,
        root: temporaryRoot,
        workspacePath,
        launchToken,
        authenticateBrowser,
        hostLog,
      });
  }
  if (answerModesOnly) {
    const registered = await rpc(
      origin,
      "workspace/create",
      {
        args: { request: { path: workspacePath } },
      },
      cookie,
    );
    await stopProcess(host);
    host = undefined;
    await installAnswerModePlugins({
      repo,
      root: temporaryRoot,
      dshBin,
      dshEnv,
      workspacePath,
    });
    const modeOptions = {
      workspaceId: registered.workspace.workspaceId,
      dshBin,
      dshVersion,
      dshEnv,
      root: temporaryRoot,
      workspacePath,
      launchToken,
      authenticateBrowser,
      hostLog,
      guideEvidenceDirectory: withBrowser
        ? (process.env.DSH_QA_GUIDE_EVIDENCE ??
          join(repo, "..", "..", ".private", "qa-implementer-guide-evidence"))
        : undefined,
    };
    if (compareAnswerModes) {
      await installAnswerModeQuestionPlugins(modeOptions);
      const { stdout } = await run(
        "dotnet",
        [
          "run",
          "--file",
          join(repo, "scripts/benchmark-answer-modes.cs"),
          "--",
          dshBin,
          temporaryRoot,
          registered.workspace.workspaceId,
          dshVersion,
        ],
        { cwd: repo, env: dshEnv },
      );
      console.log(stdout.trimEnd());
    } else {
      await runAnswerModesPass(modeOptions);
    }
  }
  if (subagentModelsOnly) {
    await stopProcess(host);
    host = undefined;
    await runSubagentModelsPass({
      formBrowser: subagentFormsOnly,
      dshBin,
      dshEnv,
      root: temporaryRoot,
      workspacePath,
      launchToken,
      authenticateBrowser,
      hostLog,
    });
  }
  completed = true;
  console.log(
    `packed DSH ${dshVersion} QA smoke passed${withBrowser || fileWriteSettingsOnly || discoverySettingsOnly || toolLoopSettingsOnly ? " with browser E2E" : ""}${chatLayoutOnly ? " (chat layout)" : ""}`,
  );
} finally {
  await stopProcess(host);
  await modelObserver?.close();
  if (!completed)
    console.error(
      hostLog.join("").replace(/([?&]token=)[^\s&#]+/gu, "$1[redacted]"),
    );
  if (!completed && keepFailedSmoke) {
    console.error(`kept failed smoke workspace: ${temporaryRoot}`);
  } else {
    await rm(temporaryRoot, { recursive: true, force: true });
  }
}
