import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { describe, expect, test } from "vitest";

import { sniffDocument } from "../src/documents/security/file-types.js";
import {
  runtime,
  scope,
  stub,
  writeInput,
} from "./documents-convert.helpers.js";

/** Small CFB directory fixture. The converter itself is supplied by the test. */
function compoundFile(stream: string, storage?: string): Buffer {
  const sectorBytes = 512;
  const bytes = Buffer.alloc(3 * sectorBytes);
  Buffer.from("d0cf11e0a1b11ae1", "hex").copy(bytes);
  bytes.writeUInt16LE(3, 26);
  bytes.writeUInt16LE(0xfffe, 28);
  bytes.writeUInt16LE(9, 30);
  bytes.writeUInt32LE(1, 44);
  bytes.writeUInt32LE(0, 48);
  bytes.fill(0xff, 76, sectorBytes);
  bytes.writeUInt32LE(1, 76);
  bytes.writeUInt32LE(0xffff_fffe, 2 * sectorBytes);
  bytes.writeUInt32LE(0xffff_fffd, 2 * sectorBytes + 4);

  function entry(
    id: number,
    name: string,
    type: number,
    right?: number,
    child?: number,
  ) {
    const offset = sectorBytes + id * 128;
    const nameBytes = Buffer.from(`${name}\0`, "utf16le");
    nameBytes.copy(bytes, offset);
    bytes.writeUInt16LE(nameBytes.length, offset + 64);
    bytes.writeUInt8(type, offset + 66);
    bytes.writeUInt32LE(0xffff_ffff, offset + 68);
    bytes.writeUInt32LE(right ?? 0xffff_ffff, offset + 72);
    bytes.writeUInt32LE(child ?? 0xffff_ffff, offset + 76);
  }
  entry(0, "Root Entry", 5, undefined, 1);
  entry(1, stream, 2, 2);
  entry(2, "1Table", 2, storage === undefined ? undefined : 3);
  if (storage !== undefined) entry(3, storage, 1);
  return bytes;
}

describe("Word 97–2003 inputs", () => {
  test("normalizes before extracting and records both backends in a reused result", async () => {
    const file = await writeInput("report.doc", compoundFile("WordDocument"));
    const documents = runtime({ config: { cache: { enabled: true } } });
    const first = await documents.toMarkdown({ file }, scope());
    const second = await documents.toMarkdown({ file }, scope());
    expect(second.markdown).toBe(first.markdown);
    expect(stub.calls.convert).toHaveLength(1);
    expect(stub.calls.extract).toHaveLength(1);
    expect(stub.calls.convert[0]).toMatchObject({ targetFormat: "docx" });
    const normalized = stub.calls.extract[0]!.inputPath;
    expect(path.basename(normalized)).toBe("source.docx");
    await expect(stat(normalized)).rejects.toMatchObject({ code: "ENOENT" });
    for (const result of [first, second]) {
      const manifest: unknown = JSON.parse(
        await readFile(result.manifestPath, "utf8"),
      );
      expect(manifest).toMatchObject({
        input: { format: "doc", filename: "report.doc" },
        backends: {
          convert: { provider: "libreoffice" },
          extract: { provider: "docling" },
        },
      });
    }
  });

  test("publishes the converted DOCX and inspects the original as Word", async () => {
    const original = compoundFile("WordDocument");
    const file = await writeInput("report.doc", original);
    const documents = runtime();
    const result = await documents.convert(
      { file, targetFormat: "docx", filename: "converted.docx" },
      scope(),
    );
    expect(result.source).toEqual({ path: file, format: "doc" });
    expect(result.files).toHaveLength(1);
    const output = result.files[0]!;
    expect(path.basename(output.path)).toBe("converted.docx");
    expect(sniffDocument(await readFile(output.path)).format).toBe("docx");
    expect(await readFile(file)).toEqual(original);
    expect(await documents.inspect({ file }, scope())).toMatchObject({
      format: "doc",
      mediaType: "application/msword",
    });
  });

  test.each([
    ["Workbook", undefined, "UNSUPPORTED_FORMAT"],
    ["WordDocument", "Macros", "MACRO_ENABLED_DOCUMENT"],
    ["WordDocument", "ObjectPool", "UNSUPPORTED_FORMAT"],
  ] as const)(
    "refuses %s/%s before launching the converter",
    async (stream, storage, code) => {
      const file = await writeInput(
        "report.doc",
        compoundFile(stream, storage),
      );
      const documents = runtime();
      await expect(
        documents.toMarkdown({ file }, scope()),
      ).rejects.toMatchObject({ code });
      await expect(
        documents.convert({ file, targetFormat: "docx" }, scope()),
      ).rejects.toMatchObject({ code });
      expect(stub.calls.convert).toHaveLength(0);
    },
  );
});
