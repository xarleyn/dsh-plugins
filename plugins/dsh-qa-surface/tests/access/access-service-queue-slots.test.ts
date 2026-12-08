import type { Agent } from "@deepseek-ai/dsh-agent";
import { describe, expect, it } from "vitest";
import { QaRequestScheduler } from "../../src/request-scheduler.js";
import { harness } from "./access-service.helpers.js";

describe("the queue ceiling of a chat", () => {
  it("keeps a higher role limit on General chats only for accounts with that role", async () => {
    const { service, accounts, admin, user } = harness({
      session: { maxActiveRequests: 2 },
    });
    const vipRole = await service.createSubrole(admin.token, {
      id: "vip",
      name: "VIP",
      enabled: true,
      capabilities: { tools: { always: [], skillGrantable: [] }, skills: [] },
      maxActiveRequests: 10,
    });
    const vip = accounts.register("vip@example.test", "password-1");
    service.updateAssignment(admin.token, user.user.id, {
      allowedSubroles: ["general"],
      defaultSubrole: "general",
    });
    service.updateAssignment(admin.token, vip.user.id, {
      allowedSubroles: ["general", "vip"],
      defaultSubrole: "general",
    });
    service.reserveSession(user.token, "session-a", null, false);
    service.reserveSession(vip.token, "session-vip-general", "general", false);
    service.reserveSession(vip.token, "session-vip-selected", "vip", false);

    expect(service.queueSlotsFor("session-a")).toBe(2);
    expect(service.queueSlotsForUser(user.user.id)).toBe(2);
    expect(service.queueSlotsForUser(vip.user.id)).toBe(10);
    expect(service.queueSlotsFor("session-vip-general")).toBe(10);
    expect(service.queueSlotsFor("session-vip-selected")).toBe(10);

    const queue = new QaRequestScheduler(
      () => 2,
      () => [],
      Date.now,
      () => false,
      (agent) => service.queueSlotsFor(String(agent.session.id)),
    );
    const submit = (id: string, signal: AbortSignal) =>
      queue.acquire({ session: { id } } as unknown as Agent, signal);
    const abort = new AbortController();
    await submit("occupied-1", abort.signal);
    await submit("occupied-2", abort.signal);
    const ordinary = submit("session-a", abort.signal);
    const vipOnGeneral = submit("session-vip-general", abort.signal);
    try {
      expect(
        queue.status("session-a", service.queueSlotsFor("session-a")),
      ).toMatchObject({
        active: 3,
        full: true,
        waiting: true,
      });
      expect(
        queue.status(
          "session-vip-general",
          service.queueSlotsFor("session-vip-general"),
        ),
      ).toMatchObject({
        active: 3,
        full: false,
        waiting: false,
      });
      await vipOnGeneral;
    } finally {
      abort.abort();
      await Promise.allSettled([ordinary, vipOnGeneral]);
      queue.dispose();
    }

    await service.updateSubrole(admin.token, "vip", {
      ...vipRole,
      enabled: false,
    });
    expect(service.queueSlotsForUser(vip.user.id)).toBe(2);
    expect(service.queueSlotsFor("session-vip-general")).toBe(2);
    expect(service.queueSlotsFor("session-vip-selected")).toBe(2);
  });

  it("puts one account above the ceiling its role names", async () => {
    const { service, admin, user } = harness({
      session: { maxActiveRequests: 2 },
    });
    await service.createSubrole(admin.token, {
      id: "analyst",
      name: "Аналитик",
      enabled: true,
      capabilities: { tools: { always: [], skillGrantable: [] }, skills: [] },
      maxActiveRequests: 4,
    });
    await service.updateAssignment(admin.token, user.user.id, {
      allowedSubroles: ["analyst"],
      defaultSubrole: "analyst",
      maxActiveRequests: 1,
    });
    service.reserveSession(user.token, "session-a", null, false);

    expect(service.queueSlotsFor("session-a")).toBe(1);
  });

  it("uses the assigned ceiling when the chat does not exist yet", async () => {
    const { service, admin, user } = harness({
      session: { maxActiveRequests: 2 },
    });
    await service.createSubrole(admin.token, {
      id: "analyst",
      name: "Аналитик",
      enabled: true,
      capabilities: { tools: { always: [], skillGrantable: [] }, skills: [] },
      maxActiveRequests: 5,
    });
    await service.updateAssignment(admin.token, user.user.id, {
      allowedSubroles: ["analyst"],
      defaultSubrole: "analyst",
    });
    // The pre-send read carries a token but no session id to name.
    expect(service.queueSlotsForUser(user.user.id)).toBe(5);
  });

  it("falls back to the deployment number through a chat without an owner", () => {
    const { service } = harness({ session: { maxActiveRequests: 2 } });
    expect(service.queueSlotsFor("session-unknown")).toBe(2);
  });

  it("lifts the ceiling outright for an account that set zero", async () => {
    const { service, admin, user } = harness({
      session: { maxActiveRequests: 2 },
    });
    await service.updateAssignment(admin.token, user.user.id, {
      allowedSubroles: ["general"],
      defaultSubrole: "general",
      maxActiveRequests: 0,
    });
    expect(service.queueSlotsForUser(user.user.id)).toBe(0);
  });

  it("refuses a role override outside the deployment's own range", async () => {
    const { service, admin } = harness();
    await expect(
      service.createSubrole(admin.token, {
        id: "greedy",
        name: "Жадная",
        enabled: true,
        capabilities: { tools: { always: [], skillGrantable: [] }, skills: [] },
        maxActiveRequests: 51,
      }),
    ).rejects.toThrow(/from 0 to 50/u);
  });

  it("refuses an account override outside the deployment's own range", async () => {
    const { service, admin, user } = harness();
    await expect(
      service.updateAssignment(admin.token, user.user.id, {
        allowedSubroles: ["general"],
        defaultSubrole: "general",
        maxActiveRequests: -1,
      }),
    ).rejects.toThrow(/from 0 to 50/u);
  });
});
