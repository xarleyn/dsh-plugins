import path from "node:path";
import { childrenNamed, parseXml } from "../comparison/ooxml/xml.js";
import type { ResolvedDocumentsConfig } from "../config.js";
import { DocumentError } from "../errors.js";
import { findZipEntry, readZipEntries, readZipEntry } from "../inspect/zip.js";
import {
  readInputBytes,
  resolveInputPath,
  type ResolvedDocumentScope,
} from "../orchestrator/scope.js";
import { sniffDocument } from "../security/file-types.js";

/** Snapshot an admitted Word reference before handing it to the renderer. */
export async function prepareUploadedReference(
  config: ResolvedDocumentsConfig,
  scope: ResolvedDocumentScope,
  requested: string,
  workDir: string,
): Promise<{ path: string; name: string; sha256: string }> {
  const file = await resolveInputPath(
    config,
    scope,
    requested,
    "referenceDocx",
  );
  const bytes = await readInputBytes(file, config, "referenceDocx");
  const format = sniffDocument(bytes, file).format;
  if (format === "docm") {
    throw new DocumentError(
      "MACRO_ENABLED_DOCUMENT",
      "referenceDocx must be a macro-free Word document",
    );
  }
  const entries = format === "docx" ? readZipEntries(bytes) : undefined;
  if (!entries || !findZipEntry(entries, "word/document.xml")) {
    throw new DocumentError(
      "UNSUPPORTED_FORMAT",
      "referenceDocx must be an unencrypted DOCX file",
    );
  }
  const relationships = entries.filter((entry) => /\.rels$/iu.test(entry.name));
  if (
    entries.some((entry) =>
      /^word\/(?:embeddings|activex)\//iu.test(entry.name),
    ) ||
    relationships.reduce((size, entry) => size + entry.uncompressedSize, 0) >
      4 * 1024 * 1024
  ) {
    throw new DocumentError(
      "INVALID_INPUT",
      "referenceDocx carries embedded objects or oversized relationships",
    );
  }
  for (const entry of relationships) {
    const xml = readZipEntry(bytes, entry);
    if (!xml || xml.length !== entry.uncompressedSize) {
      throw new DocumentError(
        "INVALID_INPUT",
        "referenceDocx has unreadable relationships",
      );
    }
    let document;
    try {
      document = parseXml(xml.toString("utf8"));
    } catch (error) {
      throw new DocumentError(
        "INVALID_INPUT",
        "referenceDocx has invalid relationships",
        { cause: error },
      );
    }
    const [parent, ...extra] = childrenNamed(document, "Relationships");
    if (parent === undefined || extra.length > 0) {
      throw new DocumentError(
        "INVALID_INPUT",
        "referenceDocx has invalid relationships",
      );
    }
    const active = childrenNamed(parent, "Relationship").some(
      ({ attributes }) => {
        const type = attributes.get("Type")?.split("/").at(-1)?.toLowerCase();
        const target = attributes.get("Target") ?? "";
        const external =
          attributes.get("TargetMode")?.toLowerCase() === "external" ||
          /^(?:[a-z][a-z\d+.-]*:|[\\/]{2})/iu.test(target);
        const hyperlink =
          type === "hyperlink" && /^(?:https?:|mailto:)/iu.test(target);
        return type === "attachedtemplate" || (external && !hyperlink);
      },
    );
    if (active) {
      throw new DocumentError(
        "INVALID_INPUT",
        "referenceDocx must use embedded formatting resources. Save the reference as a standalone DOCX.",
      );
    }
  }
  const snapshot = await scope.store.write(
    path.relative(scope.artifactRoot, path.join(workDir, "reference.docx")),
    bytes,
  );
  return {
    path: snapshot.path,
    name: path.basename(file),
    sha256: snapshot.sha256,
  };
}
