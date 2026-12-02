import { describe, expect, it, vi } from "vitest";
import { QaSessionController } from "../../src/client/QaSessionController.js";
import { resolveConfig } from "../../src/resolve-config.js";
import {
  deferredUpload,
  fileDraft,
  harness,
} from "../helpers/session-fakes.js";
import { legacy } from "../helpers/conversation-fakes.js";
import { QA_QUEUE_UNLOADED } from "../../src/shared/request-queue-failure.js";
import type { QaAnswerMode } from "../../src/shared/answer-modes.js";

async function ready() {
  const world = harness(["saved"]);
  world.stored.set("dsh-qa-surface.session:v1:/qa:session", "saved");
  const prepare = vi.fn(async () => ({ ok: true as const, value: true }));
  const upload = deferredUpload();
  upload.settle();
  const controller = new QaSessionController({
    ...world,
    config: resolveConfig({}),
    answerModesApi: { prepare },
    fileUpload: () => upload.service,
  });
  await controller.ensureSession();
  return { ...world, prepare, controller, upload };
}

describe("request-local answer mode submission", () => {
  it.each([true, false])(
    "offers the same attachment only for the matching pre-model refusal (%s)",
    async (matches) => {
      const f = await ready();
      const face = f.faces.get("saved")!;
      const binding = f.bindings.get("saved")!;
      const prompt = vi.mocked(face.face.prompt);
      try {
        expect(
          await f.controller.send("Review this file", [
            fileDraft("Демо отчёт.xlsx"),
          ]),
        ).toBe(true);
        const requestId = prompt.mock.calls[0]![3];
        const reason = {
          kind: "error",
          error: {
            code: QA_QUEUE_UNLOADED,
            requestId: matches ? requestId : "another-request",
          },
        };
        const chat = {
          legacy: legacy({
            turnEnds: new Map([[1, 3]]),
            nodes: [
              {
                kind: "turn-error",
                turn: 1,
                seq: 3,
                time: 100,
                code: QA_QUEUE_UNLOADED,
              },
            ] as never,
          }),
          timeline: {
            turnOrder: [1],
            turns: new Map([
              [1, { turn: 1, status: "closed", end: { data: { reason } } }],
            ]),
          },
        };
        binding.snapshot.set({
          ...binding.snapshot.getSnapshot(),
          views: {
            get: (target: string) => (target === "chat" ? chat : undefined),
            grouped: () => undefined,
          },
        } as never);
        binding.target.mock.results[0]?.value.set(undefined);
        expect(
          f.controller
            .getSnapshot()
            .messages.some(
              (message) =>
                message.role === "system" &&
                message.text.includes("Очередь закрылась"),
            ),
        ).toBe(true);
        expect(Boolean(f.controller.getSnapshot().canRetryQueueAdmission)).toBe(
          matches,
        );
        expect(await f.controller.retryQueueAdmission()).toBe(matches);
        expect(await f.controller.retryQueueAdmission()).toBe(false);
        expect(face.prompt).toHaveBeenCalledTimes(matches ? 2 : 1);
        expect(f.upload.service.upload).toHaveBeenCalledTimes(matches ? 2 : 1);
        if (matches)
          expect(prompt.mock.calls[1]?.[0]).toEqual(prompt.mock.calls[0]?.[0]);
      } finally {
        f.controller.dispose();
      }
    },
  );
  it("submits modes on a LAN HTTP origin without crypto.randomUUID", async () => {
    const randomValues = crypto.getRandomValues.bind(crypto);
    vi.stubGlobal("crypto", { getRandomValues: randomValues });
    const f = await ready();
    try {
      expect(await f.controller.send("question", [], null, ["rag"])).toBe(true);
      const requestId = vi.mocked(f.faces.get("saved")!.face.prompt).mock
        .calls[0]![3];
      expect(requestId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
      );
      expect(f.prepare).toHaveBeenCalledWith("", "saved", requestId, ["rag"]);
    } finally {
      f.controller.dispose();
      vi.unstubAllGlobals();
    }
  });
  it("prepares the exact native prompt identity and snapshots selection before awaiting", async () => {
    const f = await ready();
    const modes: QaAnswerMode[] = ["rag", "deep"];
    const sent = f.controller.send("question", [], null, modes);
    modes.splice(0, modes.length, "deep");
    expect(await sent).toBe(true);
    const prompt = vi.mocked(f.faces.get("saved")!.face.prompt);
    const requestId = prompt.mock.calls[0]![3];
    expect(f.prepare).toHaveBeenCalledWith("", "saved", requestId, [
      "deep",
      "rag",
    ]);
    expect(typeof requestId).toBe("string");
    expect(prompt.mock.calls[0]?.[0]).toEqual([
      { type: "text", text: "question" },
    ]);
    f.controller.dispose();
  });

  it("binds regeneration to a fresh identity with the current modes", async () => {
    const f = await ready();
    expect(await f.controller.regenerate(["rag"])).toBe(true);
    const requestId = vi.mocked(f.faces.get("saved")!.face.prompt).mock
      .calls[0]![3];
    expect(f.prepare).toHaveBeenCalledWith("", "saved", requestId, ["rag"]);
    f.controller.dispose();
  });

  it("uses the Host queue echo identity for a queued request", async () => {
    const f = await ready();
    const face = f.faces.get("saved")!;
    face.source.set({ ...face.source.getSnapshot(), running: true });
    expect(await f.controller.send("queued question", [], null, ["rag"])).toBe(
      true,
    );
    const requestId = vi.mocked(face.face.prompt).mock.calls[0]![3];
    expect(f.prepare).toHaveBeenCalledWith("", "saved", requestId, ["rag"]);
    expect(face.beginSubmission).toHaveBeenCalled();
    f.controller.dispose();
  });
});
