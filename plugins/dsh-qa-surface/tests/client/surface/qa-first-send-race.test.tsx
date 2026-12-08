// @vitest-environment jsdom

import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SessionId } from "@deepseek-ai/dsh-client-connection/client";
import type { QaAccountUserPublic } from "../../../src/types.js";
import { resolveConfig } from "../../../src/resolve-config.js";
import type {
  QaAccountsController,
  QaAccountsSnapshot,
} from "../../../src/client/QaAccountsController.js";
import { QaAuditController } from "../../../src/client/audit/controller.js";
import { QaRouteController } from "../../../src/client/QaRouteController.js";
import {
  QaSurface,
  type QaSurfaceProps,
} from "../../../src/client/QaSurface.js";
import { acknowledgeOnboarding } from "../../helpers/onboarding.js";
import { QaSurfacePanelRegistry } from "../../../src/client/panels/registry.js";
import type { QaAccessApi } from "../../../src/client/types.js";
import type { QaFormApi } from "../../../src/client/forms.js";
import {
  harness,
  landDurableUserRow,
  Source,
} from "../../helpers/session-fakes.js";

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as never;

const SAVED_SESSION = "session-saved";

function accountUser(): QaAccountUserPublic {
  return {
    id: "user-1",
    email: "user@example.com",
    displayName: "user",
    role: "user",
    createdAt: "2026-09-23T00:00:00.000Z",
    lastLoginAt: null,
    disabled: false,
    profile: {
      fullName: "Демо-пользователь",
      identities: {},
      instructions: "",
      updatedAt: null,
    },
    starters: { items: [], hideDefaults: false },
    notifications: { inApp: true, desktop: false },
  };
}

function liveAccounts() {
  const listeners = new Set<() => void>();
  let snapshot: QaAccountsSnapshot = {
    stage: "authed",
    user: accountUser(),
    ownedIds: [SAVED_SESSION],
    ownIds: [SAVED_SESSION],
    ownership: [],
    ownedRevision: 0,
  };
  const claimNewSession = vi.fn(async (sessionId: string) => {
    if (snapshot.stage !== "authed" || snapshot.ownedIds.includes(sessionId)) {
      return;
    }
    snapshot = {
      ...snapshot,
      ownedIds: [...snapshot.ownedIds, sessionId],
      ownedRevision: snapshot.ownedRevision + 1,
    };
    for (const listener of listeners) listener();
  });
  const controller = {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => snapshot,
    token: () => "token",
    ownedIds: () => (snapshot.stage === "authed" ? snapshot.ownedIds : []),
    ownerNames: () => new Map(),
    messageAuthorOf: () => undefined,
    claimNewSession,
    signOut: vi.fn(),
  } as unknown as QaAccountsController;
  return { controller, claimNewSession };
}

function accessApi(): QaAccessApi & { current: ReturnType<typeof vi.fn> } {
  return {
    // A real remote decode produces a new object on every call. That identity
    // used to rebuild the session controller after an ownedIds publication.
    current: vi.fn(async () => ({
      ok: true as const,
      value: {
        subroles: [],
        defaultSubrole: "general",
        policy: "selectable" as const,
      },
    })),
    session: vi.fn(async () => ({
      ok: true as const,
      value: {
        subrole: {
          id: "general",
          name: "Общий",
          enabled: true,
          capabilities: {
            tools: { always: [], skillGrantable: [] },
            skills: [],
          },
        },
        adminPreview: false,
      },
    })),
  } as unknown as QaAccessApi & { current: ReturnType<typeof vi.fn> };
}

let route: QaRouteController | undefined;

afterEach(() => {
  route?.dispose();
  route = undefined;
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

/**
 * Mount the surface over one harness world: a signed-in visitor who opens a new
 * chat on a route that restores a persisted conversation. Resolves once the
 * surface is live and its "New chat" button answers.
 */
async function mountSurface(
  world: ReturnType<typeof harness>,
  access = accessApi(),
  formApi?: QaFormApi,
) {
  window.history.replaceState(null, "", "/qa");
  const config = resolveConfig({
    accounts: { enabled: true },
    ui: { showReset: true },
    lockdown: { allowSessionReset: true },
    forms: { enabled: formApi !== undefined },
  });
  acknowledgeOnboarding(config);
  window.localStorage.setItem(
    "dsh-qa-surface.session:v1:/qa:session",
    SAVED_SESSION,
  );

  route = new QaRouteController();
  route.configure(config, true);
  const accounts = liveAccounts();
  const configSnapshot = { status: "ready" as const, config, error: null };
  const sectionsSnapshot = { sections: [], revision: 0 };

  render(
    <QaSurface
      {...({
        route,
        config: {
          subscribe: () => () => undefined,
          getSnapshot: () => configSnapshot,
        },
        accounts: accounts.controller,
        accessApi: access,
        formApi,
        sessions: world.sessions,
        api: world.api,
        conversation: world.conversation,
        connection: world.connection,
        secureSession: world.secureSession,
        createSession: world.createSession,
        sourceApi: {
          sources: vi.fn(async () => ({ ok: true as const, value: [] })),
        },
        panels: new QaSurfacePanelRegistry(),
        audit: new QaAuditController(),
        settingsSections: {
          subscribe: () => () => undefined,
          getSnapshot: () => sectionsSnapshot,
          register: () => () => undefined,
        },
        renderSlot: () => null,
      } as unknown as QaSurfaceProps)}
    />,
  );

  const newChat = await screen.findByRole("button", { name: "Новый чат" });
  await waitFor(() => expect(newChat).toHaveProperty("disabled", false));
  return { accounts, access, newChat };
}

it("shows reconnecting and keeps the draft in the open chat", async () => {
  const world = harness([SAVED_SESSION]);
  const link = new Source<Record<string, unknown> | undefined>({});
  await mountSurface({
    ...world,
    connection: link as unknown as typeof world.connection,
  });
  const input = screen.getByTestId<HTMLTextAreaElement>("qa-composer-input");
  fireEvent.change(input, { target: { value: "Черновик вопроса" } });

  act(() => link.set(undefined));
  const notice = screen.getByText(
    "Помощник временно недоступен. Восстанавливаем подключение…",
  );
  expect(notice.getAttribute("role")).toBe("status");
  expect(screen.queryByTestId("qa-surface-error")).toBeNull();

  act(() => link.set({}));
  expect(notice.isConnected).toBe(false);
  expect(screen.getByTestId("qa-composer-input")).toBe(input);
  expect(input.value).toBe("Черновик вопроса");
});

describe("first send from a new QA chat", () => {
  it("polls forms only for the parent across actual subagent navigation", async () => {
    const childId = "child-a" as SessionId;
    const world = harness([SAVED_SESSION, childId]);
    const initial = world.list.getSnapshot();
    world.list.set({
      ...initial,
      byId: {
        ...initial.byId,
        [childId]: {
          ...initial.byId[childId]!,
          parentId: SAVED_SESSION,
          origin: "subagent",
          blank: false,
          displayTitle: "Demo child",
        },
      },
    });
    const list = vi.fn<QaFormApi["list"]>(async (_token, id) => ({
      ok: true,
      value:
        id === SAVED_SESSION
          ? { ok: true, value: [] }
          : {
              ok: false,
              error: { code: "ACCESS_DENIED", message: "Unavailable" },
            },
    }));
    await mountSurface(world, accessApi(), { list } as unknown as QaFormApi);
    await waitFor(() =>
      expect(list).toHaveBeenCalledWith("token", SAVED_SESSION),
    );
    fireEvent.click(screen.getByTestId("qa-surface-header-agents"));
    fireEvent.click(await screen.findByTestId("qa-surface-agents-item"));
    const back = await screen.findByRole("button", { name: "← В чат" });
    await waitFor(() =>
      expect(world.retain).toHaveBeenCalledWith("child-a", {
        source: "qaSurface",
        facets: { conversation: true },
      }),
    );
    await act(async () => {
      fireEvent.focus(window);
      fireEvent(document, new Event("visibilitychange"));
    });
    expect(list.mock.calls.every(([, id]) => id === SAVED_SESSION)).toBe(true);
    expect(
      screen.queryByText(/Не удалось загрузить пошаговые формы/u),
    ).toBeNull();
    const beforeReturn = list.mock.calls.length;
    fireEvent.click(back);
    await waitFor(() =>
      expect(list.mock.calls.length).toBeGreaterThan(beforeReturn),
    );
    expect(list).toHaveBeenLastCalledWith("token", SAVED_SESSION);
    expect(
      screen.queryByText(/Не удалось загрузить пошаговые формы/u),
    ).toBeNull();
  });

  it("keeps one model picker and one composer when a new chat replaces a restored chat", async () => {
    const world = harness([SAVED_SESSION]);
    const access = accessApi();
    const deepseek = { provider: "deepseek", model: "chat" };
    const local = { provider: "local", model: "small" };
    access.userModels = vi.fn(async () => ({
      ok: true as const,
      value: {
        models: [deepseek, local].map((pair) => ({
          ...pair,
          label: pair.model,
          reasoningEfforts: [],
        })),
        choices: [deepseek, local],
        defaultModel: deepseek,
        selected: deepseek,
      },
    }));
    const { newChat } = await mountSurface(world, access);
    const model = await screen.findByTestId("qa-composer-settings-trigger");
    expect(model.closest(".dsh-qa-composer__toolbar")).toBeTruthy();
    for (let count = 0; count < 3; count++) {
      fireEvent.click(newChat);
      await waitFor(() =>
        expect(
          screen.getAllByTestId("qa-composer-settings-trigger"),
        ).toHaveLength(1),
      );
      expect(screen.getAllByTestId("qa-composer-input")).toHaveLength(1);
    }
  });
  it("survives the ownership claim and reaches the new session prompt", async () => {
    const world = harness([SAVED_SESSION]);
    let secureCalls = 0;
    let releaseFirstSend!: () => void;
    world.secureSession.mockImplementation(async (_token, sessionId) => {
      secureCalls += 1;
      // Call 1 opens the restored chat, call 2 binds the lazily materialized
      // chat, and call 3 is send-time attestation. Park the third call so the
      // ownership publication has time to exercise the React effects.
      if (secureCalls === 3) {
        await new Promise<void>((resolve) => {
          releaseFirstSend = resolve;
        });
      }
      return {
        ok: true as const,
        value: {
          sessionId,
          enabled: true,
          agentPresetMatches: true,
          workspaceMatches: true,
          modelMatches: true,
          sandboxModeMatches: true,
          approvalIsNever: true,
          permissionPreset: "qa-read-only" as const,
          toolPolicyLoaded: true,
          toolAllowList: [],
        },
      };
    });
    const { accounts, access, newChat } = await mountSurface(world);
    fireEvent.click(newChat);
    // Re-read the field on every check: a remount replaces the element, and a
    // detached one keeps its own value.
    const promptField = () => screen.getByRole("combobox");
    fireEvent.change(promptField(), { target: { value: "Первый вопрос" } });
    fireEvent.click(screen.getByRole("button", { name: "Отправить" }));

    await waitFor(() => expect(accounts.claimNewSession).toHaveBeenCalled());
    await waitFor(() => expect(world.secureSession).toHaveBeenCalledTimes(3));
    await act(async () => {
      // Let subscriptions, render and passive effects consume the ownership
      // publication before checking that it did not restart access loading.
      await Promise.resolve();
    });
    // Claiming a chat is a list update, not a new login/access principal.
    expect(access.current).toHaveBeenCalledTimes(1);
    // The ownership publication used to dispose the old controller here. Its
    // optimistic row vanished and the empty-chat welcome flashed back before
    // the replacement controller bound, which the runtime probe recorded as
    // QUESTION_TEXT_DISAPPEARED.
    const pendingRow = screen.getByTestId("qa-message");
    expect(pendingRow.getAttribute("data-status")).toBe("pending");
    expect(pendingRow.textContent).toContain("Первый вопрос");
    expect(screen.queryByTestId("qa-surface-transcript-welcome")).toBeNull();
    // Binding the new session used to remount the composer as well, which threw
    // the text away while nothing had been admitted yet: the question survived
    // only as an optimistic row, and the chat came up empty.
    expect(promptField()).toHaveProperty("value", "Первый вопрос");

    await act(async () => {
      releaseFirstSend();
    });
    await waitFor(() => {
      expect(world.faces.get("created-2")?.prompt).toHaveBeenCalledWith(
        [{ type: "text", text: "Первый вопрос" }],
        "queue",
      );
    });
    // Only now, with the session holding the prompt, does the field clear.
    await waitFor(() => expect(promptField()).toHaveProperty("value", ""));

    // The handoff from the optimistic row to the Host's own row: a running bit
    // relayed stale from the Session list used to retire the copy the surface
    // was holding, and the question blinked out until its durable node
    // assembled in the Chat slice. Exactly one copy must be rendered all the
    // way through — never zero (the blink), never two (the overlap).
    const renderedQuestion = (): number =>
      Array.from(
        document.querySelectorAll(".dsh-qa-transcript .dsh-qa-message--user"),
      ).filter((node) => node.textContent?.includes("Первый вопрос")).length;
    const created = world.faces.get("created-2");
    expect(created).toBeDefined();
    expect(renderedQuestion()).toBe(1);
    await act(async () => {
      created?.source.set({ ...created.source.getSnapshot(), running: true });
    });
    expect(renderedQuestion()).toBe(1);
    await act(async () => {
      created?.source.set({ ...created.source.getSnapshot(), running: false });
    });
    expect(renderedQuestion()).toBe(1);
    await act(async () => {
      landDurableUserRow(world.bindings.get("created-2"), "Первый вопрос");
    });
    expect(renderedQuestion()).toBe(1);
  });

  it("keeps the composer of the chat whose first session never opened", async () => {
    // The identity the fix protects is a React key: the composer, the text it
    // holds and the per-chat panels hang off `state.chatKey`. A chat whose
    // session could not be opened must keep that key, or the field holding a
    // question nobody admitted is replaced by an empty one; and a real move to
    // another chat must still drop it, or the next chat shows a text it never
    // received. Only the pair separates the key from its absence.
    const world = harness([SAVED_SESSION]);
    world.createSession.mockImplementationOnce(async () => {
      const id = String(await world.create());
      const face = world.faces.get(id);
      face?.source.set({ ...face.source.getSnapshot(), openState: "error" });
      return { ok: true as const, value: id };
    });
    const { newChat } = await mountSurface(world);
    fireEvent.click(newChat);
    const promptField = () => screen.getByRole("combobox");
    const mounted = promptField();
    fireEvent.change(mounted, { target: { value: "Первый вопрос" } });
    fireEvent.click(screen.getByRole("button", { name: "Отправить" }));

    await waitFor(() =>
      expect(screen.getByTestId("qa-surface-error").textContent).toMatch(
        /Не удалось начать чат/u,
      ),
    );
    // The very same element still carries the question: the session this chat
    // could not open did not take its identity, so nothing remounted the field.
    expect(promptField()).toBe(mounted);
    expect(promptField()).toHaveProperty("value", "Первый вопрос");
    expect(screen.getByTestId("qa-surface-error-detail").textContent).toMatch(
      /Код обращения/u,
    );
    expect(screen.getByTestId("qa-surface-error-retry")).toBeTruthy();

    // The connection recovers; retry opens the original successful create.
    const recovered = world.faces.get("created-2")!;
    recovered.source.set({
      ...recovered.source.getSnapshot(),
      openState: "open",
    });
    fireEvent.click(screen.getByTestId("qa-surface-error-retry"));
    await waitFor(() =>
      expect(screen.queryByTestId("qa-surface-error")).toBeNull(),
    );
    expect(world.createSession).toHaveBeenCalledTimes(1);
    expect(promptField()).toHaveProperty("value", "Первый вопрос");
    fireEvent.click(screen.getByRole("button", { name: "Отправить" }));
    await waitFor(() => {
      expect(world.faces.get("created-2")?.prompt).toHaveBeenCalledWith(
        [{ type: "text", text: "Первый вопрос" }],
        "queue",
      );
    });
    expect(world.createSession).toHaveBeenCalledTimes(1);
    expect(promptField()).toBe(mounted);
    await waitFor(() => expect(promptField()).toHaveProperty("value", ""));

    // A real move to another chat is a new identity, and the field comes back
    // empty: the chat being left keeps its text, the next one gets none.
    const secondNewChat = await screen.findByRole("button", {
      name: "Новый чат",
    });
    fireEvent.click(secondNewChat);
    await waitFor(() => expect(promptField()).not.toBe(mounted));
    expect(promptField()).toHaveProperty("value", "");
  });

  it("opens the first chat whose session the catalog lists only late", async () => {
    // The incident on the board: a fresh account, an empty chat and a red plate
    // reading `sessions.retain: unknown session` over a session the stand had in
    // fact created. The create answers before the row that lists it reaches the
    // browser, so the first chat has to wait the catalog out instead of
    // reporting that refusal as a chat which cannot start.
    const world = harness([SAVED_SESSION]);
    let session = "";
    world.createSession.mockImplementation(async () => {
      session = String(await world.serverSession());
      return { ok: true as const, value: session };
    });
    const { newChat } = await mountSurface(world);
    fireEvent.click(newChat);
    const promptField = () => screen.getByRole("combobox");
    fireEvent.change(promptField(), { target: { value: "Первый вопрос" } });
    fireEvent.click(screen.getByRole("button", { name: "Отправить" }));

    await waitFor(() => {
      expect(world.faces.get(session)?.prompt).toHaveBeenCalledWith(
        [{ type: "text", text: "Первый вопрос" }],
        "queue",
      );
    });
    expect(screen.queryByTestId("qa-surface-error")).toBeNull();
    expect(world.refresh).toHaveBeenCalled();
  });

  it("starts a working chat from the plate's Повторить", async () => {
    // The plate with the button is the one drawn over the chat a load restores for
    // itself, and the button re-runs that bootstrap. A refusal is a dead end only
    // if the retry leads nowhere, so this proves it leads into a chat that takes
    // the next question. A draft whose first send was refused needs no button:
    // it stays a sendable draft and the case above already sends it again.
    const world = harness([SAVED_SESSION]);
    world.retain.mockImplementationOnce(() => {
      throw new Error("sessions.retain: session is not available here");
    });
    await mountSurface(world);
    const retry = await screen.findByTestId("qa-surface-error-retry");
    expect(retry.textContent).toBe("Повторить");

    fireEvent.click(retry);
    await waitFor(() =>
      expect(screen.queryByTestId("qa-surface-error")).toBeNull(),
    );
    await waitFor(() =>
      expect(screen.getByTestId("qa-surface-root")).toHaveProperty(
        "dataset.phase",
        "ready",
      ),
    );
    const promptField = () => screen.getByRole("combobox");
    fireEvent.change(promptField(), { target: { value: "Первый вопрос" } });
    fireEvent.click(screen.getByRole("button", { name: "Отправить" }));
    await waitFor(() => {
      expect(world.faces.get(SAVED_SESSION)?.prompt).toHaveBeenCalledWith(
        [{ type: "text", text: "Первый вопрос" }],
        "queue",
      );
    });
  });
});
