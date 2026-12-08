import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QaAttachmentAccess } from "../../src/attachment-access.js";
import {
  qaSharedDocumentationAssetsRoot,
  qaUserWorkspaceDenial,
} from "../../src/user-workspace.js";
import {
  createDocumentTools,
  DocumentRuntime,
  resolveDocumentsConfig,
} from "@yadsh/dsh-documents";

const message = (ref: string) => ({
  type: "user/message",
  data: {
    content: [{ type: "file", attachment: ref }],
  },
});
const directories: string[] = [];
afterEach(() => {
  for (const dir of directories.splice(0))
    rmSync(dir, { recursive: true, force: true });
});
function fixture() {
  const base = mkdtempSync(path.join(tmpdir(), "qa-exact-attachments-"));
  directories.push(base);
  const root = path.join(base, "store"),
    work = path.join(base, "work");
  mkdirSync(root);
  mkdirSync(work);
  const files = new Map(
    ["own", "foreign", "new"].map((name) => {
      const file = path.join(root, `${name}.txt`);
      writeFileSync(file, name);
      return [name, file];
    }),
  );
  const grants = new Map<string, readonly string[]>();
  const documents = {
    registerInputRoots: (id: string, paths: readonly string[]) => {
      grants.set(id, paths);
      return () => {
        grants.delete(id);
      };
    },
  };
  let currentDocuments = documents;
  const ctx = {
    get: (name: string) =>
      name === "attachments"
        ? {
            root,
            fileHostPath: (ref: string | { attachmentId: string }) => {
              const file = files.get(
                typeof ref === "string" ? ref : ref.attachmentId,
              );
              if (file === undefined) throw new Error("Unknown reference");
              return file;
            },
          }
        : name === "documents"
          ? currentDocuments
          : undefined,
  };
  return {
    root,
    work,
    files,
    grants,
    ctx,
    replaceDocuments: (next: typeof documents) => {
      currentDocuments = next;
    },
  };
}

describe("exact conversation attachment capabilities", () => {
  it("uses a resumed image upload and a published docs image in document_create", async () => {
    const f = fixture();
    const objects = path.join(f.root, "objects", "ab");
    const docs = path.join(f.root, "..", "docs");
    const assetsRoot = path.join(docs, "_assets");
    mkdirSync(objects, { recursive: true });
    mkdirSync(assetsRoot, { recursive: true });
    const upload = path.join(objects, "abcd");
    const other = path.join(objects, "ef01");
    const published = path.join(assetsRoot, "diagram.png");
    const png = Buffer.from("89504e470d0a1a0a", "hex");
    writeFileSync(upload, png);
    writeFileSync(other, Buffer.concat([png, Buffer.from("other")]));
    writeFileSync(published, Buffer.concat([png, Buffer.from("docs")]));
    f.files.set("upload", upload);
    f.files.set("other", other);
    const context = {
      get: (name: string) =>
        name === "attachments"
          ? {
              root: f.root,
              imageHostPath: (ref: string) => f.files.get(ref),
            }
          : f.ctx.get(name),
    };
    const imageMessage = (attachment: string) => ({
      type: "user/message",
      data: { content: [{ type: "image", attachment }] },
    });
    let shared: string[] = [docs];
    const access = new QaAttachmentAccess(
      context as never,
      {
        readEvents: async (id) =>
          id === "owner" ? [imageMessage("upload")] : [],
      },
      () => qaSharedDocumentationAssetsRoot(docs, shared),
    );
    await access.admit({ id: "owner" });
    await access.admit({
      id: "other",
      snapshotEvents: () => [imageMessage("other")],
    });
    access.observe("owner", [
      { ...imageMessage("other"), type: "assistant/message" },
    ]);
    expect(access.files("owner")).toEqual([upload]);
    expect(f.grants.get("owner")).toEqual([upload, assetsRoot]);
    expect(qaSharedDocumentationAssetsRoot(docs, [f.work])).toBeUndefined();

    const runtime = new DocumentRuntime({ config: resolveDocumentsConfig({}) });
    const render = vi
      .spyOn(runtime.providers.docx, "render")
      .mockImplementation(async ({ assetsDir, outputPath, sourcePath }) => {
        expect(readFileSync(path.join(assetsDir!, "abcd.png"))).toEqual(png);
        expect(readFileSync(path.join(assetsDir!, "diagram.png"))).toEqual(
          Buffer.concat([png, Buffer.from("docs")]),
        );
        expect(readFileSync(sourcePath, "utf8")).toContain(
          "![Upload](assets/abcd.png)",
        );
        writeFileSync(outputPath, "fixture");
        return {
          path: outputPath,
          size: 7,
          sha256: "0".repeat(64),
          backend: { provider: "pandoc" },
          warnings: [],
        };
      });
    const create = createDocumentTools({
      runtime,
      extraInputRoots: (id) => f.grants.get(id ?? "") ?? [],
    }).find((tool) => tool.name === "document_create")!;
    const args = {
      content:
        "![Upload](assets/figure-1.png)\n\n![Diagram](assets/diagram.png)",
      formats: ["docx"],
      assets: [
        { id: "figure-1", path: upload },
        { id: "diagram", path: published },
      ],
    };
    const execute = (id: string) =>
      create.execute(args, {
        agent: { session: { header: { id, cwd: f.work } } },
      } as never);
    await expect(execute("owner")).resolves.toMatchObject({
      files: [{ status: "created" }],
    });
    await expect(execute("other")).rejects.toMatchObject({
      code: "PATH_NOT_ALLOWED",
    });
    shared = [];
    access.observe("owner", []);
    await expect(execute("owner")).rejects.toMatchObject({
      code: "PATH_NOT_ALLOWED",
    });
    expect(render).toHaveBeenCalledTimes(1);
  });

  it("opens a downloaded workbook by its exact path and restores the grant only in its owning chat", async () => {
    const f = fixture();
    const access = new QaAttachmentAccess(f.ctx as never);
    const runtime = new DocumentRuntime({ config: resolveDocumentsConfig({}) });
    const template = await runtime.createSpreadsheet(
      { filename: "fixture.xlsx", sheets: [{ name: "Данные", rows: [[23]] }] },
      { workspaceRoot: f.work },
    );
    const bytes = readFileSync(template.files[0]!.path);
    const name = "Демо отчёт.xlsx";
    const file = path.join(f.root, name);
    writeFileSync(file, bytes);
    f.files.set("workbook", file);
    await access.admit({ id: "owner" });
    await access.admit({ id: "other" });
    expect(access.grantFile("owner", file)).toBe(file);
    const receipt = {
      type: "tool/result",
      data: {
        meta: {
          qaDownloadedFile: {
            sessionId: "owner",
            attachment: {
              attachmentId: "workbook",
              name,
              bytes: bytes.byteLength,
            },
          },
        },
        message: { isError: false },
      },
    };
    const inspect = createDocumentTools({
      runtime,
      extraInputRoots: (sessionId) => f.grants.get(sessionId ?? "") ?? [],
    }).find((tool) => tool.name === "spreadsheet_inspect")!;
    const read = (id: string, input = file) =>
      inspect.execute({ file: input }, {
        signal: new AbortController().signal,
        agent: { session: { header: { id, cwd: f.work } } },
      } as never);
    expect(await read("owner")).toMatchObject({
      sheets: [{ name: "Данные", rows: 1 }],
    });
    access.revoke("owner");
    await access.admit({ id: "owner", snapshotEvents: () => [receipt] });
    expect(await read("owner")).toMatchObject({ sheets: [{ name: "Данные" }] });
    access.observe("other", [
      receipt,
      {
        type: "tool/result",
        data: { message: { content: [{ type: "text", text: file }] } },
      },
    ]);
    access.observe("owner", [
      {
        type: "tool/result",
        data: {
          message: {
            content: [{ type: "text", text: f.files.get("foreign") }],
          },
        },
      },
    ]);
    await expect(read("owner", f.files.get("foreign"))).rejects.toMatchObject({
      code: "FILE_NOT_FOUND",
    });
    await expect(read("other")).rejects.toMatchObject({
      code: "FILE_NOT_FOUND",
    });
    await expect(
      read("owner", path.join(f.root, "missing.xlsx")),
    ).rejects.toMatchObject({ code: "FILE_NOT_FOUND" });
  });
  it("preserves accepted own files, excludes other accounts and raw paths, and inherits only the admitted scope", async () => {
    const f = fixture();
    const access = new QaAttachmentAccess(f.ctx as never);
    await access.admit({
      id: "a",
      snapshotEvents: () => [message("own"), message("unknown")],
    });
    await access.admit({ id: "b", snapshotEvents: () => [message("foreign")] });
    access.observe("a", [
      { type: "assistant/message", data: message("foreign").data },
      { type: "tool/result", data: message("foreign").data },
      {
        type: "user/message",
        data: { content: [{ type: "text", text: f.files.get("foreign") }] },
      },
    ]);
    access.inherit({ id: "child" }, "a");
    expect(access.files("child")).toEqual([f.files.get("own")]);
    expect(f.grants.get("a")).toEqual([f.files.get("own")]);
    expect(f.grants.get("child")).toEqual([f.files.get("own")]);
    for (const target of [
      f.root,
      f.files.get("foreign")!,
      `${f.files.get("own")!}.sibling`,
    ]) {
      expect(
        qaUserWorkspaceDenial(
          {
            name: "str_replace_editor",
            arguments: { command: "view", path: target },
          },
          f.work,
          f.root,
          {
            attachmentFiles: access.files("a"),
          },
        ),
      ).toMatch(/outside/u);
    }
    access.observe("a", [message("new")]);
    expect(f.grants.get("child")).toEqual([
      f.files.get("own"),
      f.files.get("new"),
    ]);
    expect(
      qaUserWorkspaceDenial(
        { name: "read", arguments: { file_path: f.files.get("new") } },
        f.work,
        f.root,
        {
          attachmentFiles: access.files("a"),
        },
      ),
    ).toBeUndefined();
    access.revoke("child");
    expect(f.grants.has("child")).toBe(false);
    expect(access.files("a")).toHaveLength(2);
    access.dispose();
    expect(f.grants.size).toBe(0);
  });

  it("restores the persisted prefix and includes a prompt accepted during hydration before its first read", async () => {
    const f = fixture();
    let finish!: (events: readonly unknown[]) => void;
    const history = new Promise<readonly unknown[]>((resolve) => {
      finish = resolve;
    });
    const access = new QaAttachmentAccess(f.ctx as never, {
      readEvents: () => history,
    });
    const live: unknown[] = [];
    const ready = access.admit({ id: "a", snapshotEvents: () => live });
    live.push(message("new"));
    access.observe("a", live);
    finish([message("own")]);
    await ready;
    expect(new Set(access.files("a"))).toEqual(
      new Set([f.files.get("own"), f.files.get("new")]),
    );
    expect(f.grants.get("a")).not.toContain(f.root);
  });

  it("does not revive grants after disposal during a persisted read", async () => {
    const f = fixture();
    let finish!: (events: readonly unknown[]) => void;
    const restoreFiles = vi.fn();
    const access = new QaAttachmentAccess(f.ctx as never, {
      readEvents: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
      restoreFiles,
    });
    const ready = access.admit({ id: "a" });
    access.dispose();
    finish([message("own")]);
    await ready;
    expect(access.files("a")).toEqual([]);
    expect(f.grants.size).toBe(0);
    expect(restoreFiles).not.toHaveBeenCalled();
  });

  it("reinstalls the same exact files after the Documents service remounts", async () => {
    const f = fixture();
    const access = new QaAttachmentAccess(f.ctx as never);
    await access.admit({ id: "a", snapshotEvents: () => [message("own")] });
    const registerInputRoots = vi.fn(() => () => {});
    f.replaceDocuments({ registerInputRoots });
    access.observe("a", []);
    expect(registerInputRoots).toHaveBeenCalledExactlyOnceWith("a", [
      f.files.get("own"),
    ]);
    expect(f.grants.size).toBe(0);
    await access.admit({ id: "a" });
    expect(registerInputRoots).toHaveBeenCalledOnce();
    access.dispose();
  });

  it("revokes a failed hydration and allows a later verified retry", async () => {
    const f = fixture();
    const readEvents = vi
      .fn()
      .mockRejectedValueOnce(new Error("unavailable"))
      .mockResolvedValueOnce([message("own")]);
    const access = new QaAttachmentAccess(f.ctx as never, { readEvents });
    await expect(access.admit({ id: "a" })).rejects.toThrow("unavailable");
    expect(access.files("a")).toEqual([]);
    await access.admit({ id: "a" });
    expect(access.files("a")).toEqual([f.files.get("own")]);
    access.dispose();
  });
});
