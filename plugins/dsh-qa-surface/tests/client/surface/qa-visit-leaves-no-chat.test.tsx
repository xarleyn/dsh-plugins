// @vitest-environment jsdom

import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  type RenderResult,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveConfig } from "../../../src/resolve-config.js";
import type { ResolvedQaSurfaceConfig } from "../../../src/types.js";
import { QaAuditController } from "../../../src/client/audit/controller.js";
import { QaRouteController } from "../../../src/client/QaRouteController.js";
import {
  QaSurface,
  type QaSurfaceProps,
} from "../../../src/client/QaSurface.js";
import { acknowledgeOnboarding } from "../../helpers/onboarding.js";
import { QaModal } from "../../../src/client/components/QaModal.js";
import { QaSurfacePanelRegistry } from "../../../src/client/panels/registry.js";
import type { QaAccessApi } from "../../../src/client/types.js";
import {
  harness,
  type QaSessionTestWorld,
} from "../../helpers/session-fakes.js";

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as never;

let route: QaRouteController | undefined;
let view: RenderResult | undefined;

afterEach(() => {
  route?.dispose();
  route = undefined;
  view?.unmount();
  view = undefined;
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});

/**
 * The access answer, held by identity: a remote decode hands out a fresh object
 * per call, and that used to rebuild the session controller under the composer.
 */
function accessApi() {
  const value = {
    ok: true as const,
    value: {
      subroles: [],
      defaultSubrole: "general",
      policy: "selectable" as const,
    },
  };
  return {
    current: vi.fn(async () => value),
    session: vi.fn(async () => ({ ok: false as const, error: null })),
  } as unknown as QaAccessApi;
}

/** Mount the surface over one world, as a visitor who arrives with no chat. */
function mount(world: QaSessionTestWorld): ResolvedQaSurfaceConfig {
  window.history.replaceState(null, "", "/qa");
  const config = resolveConfig({
    ui: { showReset: true, showSessionList: true },
    lockdown: { allowSessionReset: true },
  });
  acknowledgeOnboarding(config);
  route = new QaRouteController();
  route.configure(config, true);
  const access = accessApi();
  const configSnapshot = { status: "ready" as const, config, error: null };
  view = render(
    <QaSurface
      {...({
        route,
        config: {
          subscribe: () => () => undefined,
          getSnapshot: () => configSnapshot,
        },
        accessApi: access,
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
          getSnapshot: () => ({ sections: [], revision: 0 }),
          register: () => () => undefined,
        },
        renderSlot: () => null,
      } as unknown as QaSurfaceProps)}
    />,
  );
  return config;
}

const historyRows = (): number =>
  document.querySelectorAll("[data-testid='qa-surface-sidebar-item']").length;

describe("a visit to the QA surface", () => {
  it("keeps initial composer autofocus when the queued frame has no new focus owner", async () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
      frames.push(callback),
    );
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    mount(harness());
    const composer = await screen.findByRole("combobox");
    composer.blur();
    expect(document.activeElement).toBe(document.body);
    act(() => {
      for (const callback of frames.splice(0)) callback(performance.now());
    });
    expect(document.activeElement).toBe(composer);
  });

  it("keeps an input selected before its initial composer focus frame runs", async () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
      frames.push(callback),
    );
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    mount(harness());
    await screen.findByRole("combobox");
    const external = render(<input aria-label="External demo field" />);
    const field = screen.getByLabelText("External demo field");
    field.focus();
    act(() => {
      for (const callback of frames.splice(0)) callback(performance.now());
    });
    expect(document.activeElement).toBe(field);
    external.unmount();
  });

  it("keeps an opened dialog's keyboard before the initial composer frame runs", async () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
      frames.push(callback),
    );
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    mount(harness());
    await screen.findByRole("combobox");
    const modal = render(
      <QaModal
        open
        title="Demo dialog"
        closeLabel="Close demo dialog"
        onClose={() => undefined}
      >
        <input aria-label="Dialog field" />
      </QaModal>,
    );
    const field = screen.getByLabelText("Dialog field");
    field.focus();
    act(() => {
      for (const callback of frames.splice(0)) callback(performance.now());
    });
    expect(document.activeElement).toBe(field);
    modal.unmount();
  });
  it("leaves no chat in the history over three visits", async () => {
    const world = harness();
    for (let visit = 0; visit < 3; visit += 1) {
      mount(world);
      await screen.findByRole("combobox");
      expect(historyRows()).toBe(0);
      view?.unmount();
      view = undefined;
    }
    // Not a Host session, not a row, not a line in this browser's index.
    expect(world.createSession).not.toHaveBeenCalled();
    expect(
      window.localStorage.getItem("dsh-qa-surface.session:v1:/qa:chats") ??
        "[]",
    ).toBe("[]");
  });

  it("leaves exactly one chat once the visitor sends a question", async () => {
    const world = harness();
    mount(world);
    const field = await screen.findByRole<HTMLTextAreaElement>("combobox");
    await waitFor(() => expect(field.disabled).toBe(false));
    fireEvent.change(field, { target: { value: "Первый вопрос" } });
    const send = screen.getByRole<HTMLButtonElement>("button", {
      name: "Отправить",
    });
    expect(send.disabled).toBe(false);
    fireEvent.click(send);

    // The chat lands in the history with the session its first question
    // materialized, and stays a single row.
    await waitFor(() => expect(world.createSession).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect(world.faces.get("created-1")?.prompt).toHaveBeenCalledOnce(),
    );
    expect(world.list.getSnapshot().ids).toEqual(["created-1"]);
    expect(
      window.localStorage.getItem("dsh-qa-surface.session:v1:/qa:chats"),
    ).toContain("created-1");
    await waitFor(() => expect(historyRows()).toBe(1));
    expect(screen.getByTestId("qa-surface-sidebar-item").textContent).toContain(
      "Новый чат",
    );
  });
});
