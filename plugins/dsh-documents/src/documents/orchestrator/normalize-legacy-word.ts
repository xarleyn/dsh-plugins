import { writeFile } from "node:fs/promises";
import path from "node:path";

import { DocumentError } from "../errors.js";
import { findZipEntry, readZipEntries } from "../inspect/zip.js";
import { sniffDocument } from "../security/file-types.js";
import { withRenderSlot, type DocumentRuntimeDeps } from "./runtime-deps.js";
import { readInputBytes } from "./scope.js";

/**
 * Give the converter the exact admitted bytes. LibreOffice derives the output
 * name from this fixed input name inside a fresh, private work directory.
 */
export async function normalizeLegacyWord(
  deps: DocumentRuntimeDeps,
  bytes: Buffer,
  workDir: string,
  signal: AbortSignal | undefined,
) {
  const converter = deps.providers.converter;
  if (!converter.supports("doc", "docx"))
    throw new DocumentError(
      "BACKEND_UNAVAILABLE",
      "the document converter cannot normalize Word 97–2003 files",
    );

  const inputPath = path.join(workDir, "source.doc");
  const outputPath = path.join(workDir, "source.docx");
  await writeFile(inputPath, bytes, { flag: "wx", mode: 0o600 });
  const converted = await withRenderSlot(deps, signal, () =>
    converter.convert({
      inputPath,
      outputPath,
      workDir,
      targetFormat: "docx",
      ...(signal === undefined ? {} : { signal }),
    }),
  );
  const docx = await readInputBytes(outputPath, deps.config, "converted DOCX");
  const archive = readZipEntries(docx);
  if (
    sniffDocument(docx, outputPath).format !== "docx" ||
    archive === undefined ||
    findZipEntry(archive, "word/document.xml") === undefined
  ) {
    throw new DocumentError(
      "CONVERSION_FAILED",
      "the legacy Word conversion did not produce a DOCX",
    );
  }
  if (
    archive.some(({ name }) => /^word\/(?:embeddings|activex)\//iu.test(name))
  ) {
    throw new DocumentError(
      "UNSUPPORTED_FORMAT",
      "the converted DOCX contains active embedded content",
    );
  }
  return {
    path: outputPath,
    bytes: docx,
    backend: converted.backend,
    warnings: converted.warnings,
  };
}
