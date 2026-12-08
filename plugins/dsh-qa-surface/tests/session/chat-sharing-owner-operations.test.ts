import { afterEach, describe, expect, it, vi } from "vitest";
import { dirname } from "node:path";
import { QaSurface } from "../../src/index.js";
import { sharingFixture } from "./chat-sharing.helpers.js";
import {
  qaChatPublishedFile,
  qaChatAttachmentPath,
} from "../../src/chat-sharing/resources.js";
import type { Context } from "@deepseek-ai/cordis";
const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanup.splice(0)) close();
});
describe("shared resources and privileged QA operations", () => {
  it("reads owner audit summaries without resuming or attesting a historical agent", async () => {
    const f = sharingFixture();
    cleanup.push(() => f.store.storage.close());
    const surface = Object.create(QaSurface.prototype) as QaSurface;
    const summary = vi.fn(() => ({ available: false }));
    const audit = vi.fn(async () => ({ available: false }));
    const secureSession = vi.fn(async () => {
      throw new Error("historical composition mismatch");
    });
    Object.assign(surface, {
      chatSharingStore: f.store,
      accountRemotes: { resolve: () => f.accounts },
      getConfig: () => ({ accounts: { enabled: true } }),
      ctx: { get: () => ({ summary, audit }) },
      secureSession,
    });
    for (let count = 0; count < 3; count++) {
      await expect(
        surface.chatAudit(f.owner.token, "chat-a", false),
      ).resolves.toEqual({ available: false });
    }
    expect(secureSession).not.toHaveBeenCalled();
    expect(summary).toHaveBeenCalledTimes(3);
    for (const token of [
      f.reader.token,
      f.collaborator.token,
      f.outsider.token,
    ]) {
      await expect(surface.chatAudit(token, "chat-a", false)).rejects.toThrow();
    }
    expect(summary).toHaveBeenCalledTimes(3);
    await expect(
      surface.chatAudit(f.owner.token, "chat-a", true),
    ).rejects.toThrow("historical composition mismatch");
    expect(secureSession).toHaveBeenCalledOnce();
    expect(audit).not.toHaveBeenCalled();
  });

  it("refuses participant approvals, question answers and directory browsing on the server", async () => {
    const f = sharingFixture();
    cleanup.push(() => f.store.storage.close());
    const surface = Object.create(QaSurface.prototype) as QaSurface;
    const admission = { secureSession: vi.fn(async () => {}) };
    Object.assign(surface, {
      chatSharingStore: f.store,
      accountRemotes: { resolve: () => f.accounts },
      getConfig: () => ({ accounts: { enabled: true } }),
      admission,
    });
    for (const token of [
      f.reader.token,
      f.collaborator.token,
      f.outsider.token,
    ]) {
      await expect(
        surface.answerApproval(
          token,
          "chat-a",
          "approval-demo",
          "allow-once" as never,
        ),
      ).rejects.toThrow();
      await expect(
        surface.answerQuestion(token, "chat-a", "question-demo", []),
      ).rejects.toThrow();
      await expect(
        surface.cancelQuestion(token, "chat-a", "question-demo"),
      ).rejects.toThrow();
      await expect(
        surface.approveDocumentWorkflow(
          token,
          "chat-a",
          "workflow-demo",
          1,
          "a".repeat(64),
        ),
      ).rejects.toThrow();
      await expect(
        surface.listWorkspaceFiles(token, "chat-a", ""),
      ).rejects.toThrow();
    }
    expect(admission.secureSession).not.toHaveBeenCalled();
  });
  it("withholds a workspace listing if the owner's account was disabled during admission", async () => {
    const f = sharingFixture();
    cleanup.push(
      () => f.store.storage.close(),
      () => f.accounts.close(),
    );
    const surface = Object.create(QaSurface.prototype) as QaSurface;
    Object.assign(surface, {
      chatSharingStore: f.store,
      accountRemotes: { resolve: () => f.accounts },
      getConfig: () => ({
        accounts: { enabled: true },
        sources: { filePreview: { enabled: true, maxListingEntries: 10 } },
      }),
      ctx: {
        agents: {
          get: () => ({ session: { header: { cwd: dirname(f.dbPath) } } }),
        },
      },
      admission: {
        secureSession: async () => {
          f.accounts.setAccessDisabled(f.owner.user.id, true);
        },
      },
      logger: { debug: vi.fn() },
    });
    await expect(
      surface.listWorkspaceFiles(f.owner.token, "chat-a", ""),
    ).rejects.toThrow("(reason: unavailable)");
  });

  it("reuses only published sources, structured produced outputs and exact attachment references", () => {
    const events = [
      {
        type: "user/message",
        data: {
          content: [
            {
              type: "file",
              attachment: {
                attachmentId: "file-demo",
                name: "demo.txt",
                bytes: 3,
              },
            },
          ],
        },
      },
      {
        type: "tool/call",
        data: { callId: "call-demo", name: "document_create" },
      },
      {
        type: "tool/result",
        data: {
          message: {
            source: { callId: "call-demo" },
            content: [
              {
                type: "text",
                text: "docx: .qa/artifacts/documents/demo/report.docx (20 B)",
              },
            ],
          },
        },
      },
    ];
    const ctx = {
      sessions: {
        get: () => ({
          header: { cwd: "/demo-workspace" },
          snapshotEvents: () => events,
        }),
      },
      get: () => ({
        fileHostPath: () => "/demo-attachments/file-demo/demo.txt",
      }),
    } as unknown as Context;
    expect(
      qaChatPublishedFile(
        ctx,
        "chat-a",
        "/demo-workspace/source.md",
        (_id, path) => path.endsWith("source.md"),
      ),
    ).toBe(true);
    expect(
      qaChatPublishedFile(
        ctx,
        "chat-a",
        ".qa/artifacts/documents/demo/report.docx",
        () => false,
      ),
    ).toBe(true);
    expect(
      qaChatPublishedFile(
        ctx,
        "chat-a",
        "/demo-attachments/file-demo/demo.txt",
        () => false,
      ),
    ).toBe(true);
    expect(
      qaChatPublishedFile(
        ctx,
        "chat-a",
        "/demo-workspace/credentials.txt",
        () => false,
      ),
    ).toBe(false);
    expect(
      qaChatPublishedFile(
        ctx,
        "chat-a",
        "../private-account/report.docx",
        () => false,
      ),
    ).toBe(false);
    expect(qaChatAttachmentPath(ctx, "chat-a", "file-demo")).toBe(
      "/demo-attachments/file-demo/demo.txt",
    );
    expect(() => qaChatAttachmentPath(ctx, "chat-a", "other-file")).toThrow(
      "unavailable",
    );
  });

  it("publishes a successful native write only at its recorded in-workspace path", () => {
    const cwd = "/demo-workspace";
    const receipt = (callId: string, file: string, isError = false) => [
      { type: "tool/call", data: { callId, name: "write" } },
      {
        type: "tool/result",
        data: {
          meta: { path: file, operation: "create" },
          message: { source: { callId }, isError, content: [] },
        },
      },
    ];
    const events = [
      ...receipt("created", `${cwd}/notes/report.md`),
      ...receipt("failed", `${cwd}/notes/failed.md`, true),
      ...receipt("elsewhere", "/demo-shared/report.md"),
    ];
    const ctx = {
      sessions: {
        get: () => ({ header: { cwd }, snapshotEvents: () => events }),
      },
    } as unknown as Context;
    const published = (file: string) =>
      qaChatPublishedFile(ctx, "chat-a", file, () => false);

    expect(published("notes/report.md")).toBe(true);
    expect(published("report.md")).toBe(false);
    expect(published("notes/failed.md")).toBe(false);
    expect(published("/demo-shared/report.md")).toBe(false);
  });

  it("attests the owner's principal when a shared participant opens the chat", async () => {
    const f = sharingFixture();
    cleanup.push(() => f.store.storage.close());
    const surface = Object.create(QaSurface.prototype) as QaSurface;
    const secureOwner = vi.fn(async () => ({
      sessionId: "chat-a",
      enabled: true,
    }));
    const principals = { attest: vi.fn() };
    Object.assign(surface, {
      chatSharingStore: f.store,
      accountRemotes: { resolve: () => f.accounts },
      getConfig: () => ({
        accounts: { enabled: true, showOtherUsersChats: false },
      }),
      admission: { secureSessionForUser: secureOwner },
      integrationPrincipals: principals,
      logger: { warn: vi.fn(), error: vi.fn() },
    });
    expect(
      (await surface.secureSession(f.collaborator.token, "chat-a")).chatAccess
        ?.mode,
    ).toBe("collaborate");
    expect(secureOwner).toHaveBeenCalledWith(f.owner.user.id, "chat-a");
    await expect(
      surface.secureSession(f.outsider.token, "chat-a"),
    ).rejects.toThrow();
    expect(principals.attest).not.toHaveBeenCalled();
  });
});
