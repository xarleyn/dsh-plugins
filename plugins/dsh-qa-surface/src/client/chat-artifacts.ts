import type { QaArtifactView } from "../types.js";
import { canonicalizeWorkspacePath } from "../provenance/normalize.js";

/**
 * The files one turn produced, read out of the tool results that produced them.
 *
 * A document the agent made is the result of the conversation, but nothing
 * carries it into the transcript: it is a file in the chat's own workspace, and
 * the only trace it leaves is the line the producing tool rendered. Reading
 * those receipts is what turns a paragraph that mentions a file into a card a
 * person can open and download, so the reader does not have to know the files
 * tab exists to receive what they asked for.
 *
 * Document tools report each output as `<format>: <path> (<size>, sha256 …)`.
 * Native writes attest the destination in their saved result. Both paths are
 * shown relative to the workspace.
 */

/** The tools that hand a file to the user, and the formats each reports. */
const PRODUCED_FORMATS: Readonly<Record<string, readonly string[]>> =
  Object.freeze({
    document_create: ["docx", "pdf"],
    spreadsheet_create: ["xlsx", "csv", "tsv", "ods", "fods"],
    spreadsheet_edit: ["xlsx", "csv", "tsv"],
    qa_trip_ids: ["xlsx"],
    document_convert: ["docx", "pdf", "md"],
    document_to_markdown: ["markdown"],
    document_from_url: ["markdown"],
    document_workflow_draft: ["markdown"],
    document_workflow_read: ["markdown"],
    document_workflow_review: ["markdown"],
    document_workflow_export: ["docx", "pdf"],
  });

/** One reported file: `<format>: <path>` with an optional `(<size>, …)`. */
const FILE_LINE = /^([a-z][a-z0-9]*):\s+(.+?)(?:\s+\(([^()]*)\))?$/u;

/** A path spelled from the filesystem root, which the fence would refuse. */
function isAbsolutePath(value: string): boolean {
  return (
    value.startsWith("/") ||
    value.startsWith("\\") ||
    /^[A-Za-z]:[\\/]/u.test(value)
  );
}

/** `12.3 KiB` back to bytes; an unparseable size reads as unknown. */
const UNIT_SCALES: Readonly<Record<string, number>> = Object.freeze({
  b: 1,
  kib: 1_024,
  mib: 1_048_576,
  gib: 1_073_741_824,
});

function reportedBytes(details: string | undefined): number | null {
  const size = /^([\d.]+)\s*([A-Za-z]+)$/u.exec(
    details?.split(",")[0]?.trim() ?? "",
  );
  if (size === null) return null;
  const value = Number.parseFloat(size[1] ?? "");
  const scale = UNIT_SCALES[(size[2] ?? "").toLowerCase()];
  if (!Number.isFinite(value) || value < 0 || scale === undefined) return null;
  return Math.round(value * scale);
}

/** Last segment of a reported path, spelled with forward slashes. */
function baseName(path: string): string {
  const segments = path.split(/[/\\]/u).filter((segment) => segment !== "");
  return segments[segments.length - 1] ?? path;
}

/**
 * Whether a reported name is a file. A produced document always carries its
 * extension, while a prose line that happens to start with a format word — a
 * summary the tool wrote, a translation of the status — does not. Reading the
 * one as the other would card a sentence.
 */
function isFileName(value: string): boolean {
  return /^[^./\\][^/\\]*\.[A-Za-z][A-Za-z0-9]{0,9}$/u.test(baseName(value));
}

/** Older journals may retain only the native write tool's rendered receipt. */
const WRITE_RECEIPT =
  /^<path>([^\r\n]+)<\/path>\r?\n<type>file<\/type>\r?\n<content>\r?\n(?:Created|Updated) file\r?\n<\/content>$/u;
const EDITOR_CREATE_RECEIPT = /^New file created successfully at: ([^\r\n]+)$/u;

function artifactOfWrite(
  toolName: "write" | "str_replace_editor",
  output: string | null,
  presentation: unknown,
  workspaceRoot: string | undefined,
): readonly QaArtifactView[] {
  const meta = presentation as
    | { readonly operation?: unknown; readonly path?: unknown }
    | null
    | undefined;
  const rawPath =
    toolName === "write" &&
    (meta?.operation === "create" || meta?.operation === "update") &&
    typeof meta.path === "string"
      ? meta.path
      : (toolName === "write" ? WRITE_RECEIPT : EDITOR_CREATE_RECEIPT).exec(
          output?.trim() ?? "",
        )?.[1];
  if (rawPath === undefined) return [];
  const path = canonicalizeWorkspacePath(rawPath, workspaceRoot);
  if (
    path === "" ||
    path === "." ||
    path === ".." ||
    path.startsWith("../") ||
    isAbsolutePath(path)
  )
    return [];
  const name = baseName(path);
  const format = /\.([^.]+)$/u.exec(name)?.[1]?.toLowerCase() ?? "file";
  return [{ path, name, format, bytes: null }];
}

/**
 * The files one tool result reports, in the order it reported them.
 *
 * `output` is the rendered text of the result, the same string the work group
 * shows. A tool that produced nothing — a read, an inspection, a refusal — is
 * not in the table and contributes no artifact.
 */
export function artifactsOfToolResult(
  toolName: string,
  output: string | null,
  presentation?: unknown,
  workspaceRoot?: string,
): readonly QaArtifactView[] {
  if (toolName === "write" || toolName === "str_replace_editor")
    return artifactOfWrite(toolName, output, presentation, workspaceRoot);
  const formats = PRODUCED_FORMATS[toolName];
  if (formats === undefined || output === null) return [];
  const artifacts: QaArtifactView[] = [];
  const workflowId = /^workflow:\s+(wf_[0-9a-f-]{36})$/mu.exec(output)?.[1];
  const revision = Number(/^revision:\s+(\d+)$/mu.exec(output)?.[1]);
  const sha256 = /^draft-sha256:\s+([0-9a-f]{64})$/mu.exec(output)?.[1];
  const status = /^status:\s+(\w+)$/mu.exec(output)?.[1];
  for (const line of output.split(/\r?\n/u)) {
    const reported = FILE_LINE.exec(line.trim());
    if (reported === null) continue;
    const format = reported[1] ?? "";
    const path = reported[2] ?? "";
    if (!formats.includes(format)) continue;
    if (path === "failed" || !isFileName(path) || isAbsolutePath(path))
      continue;
    artifacts.push({
      path,
      name: baseName(path),
      format,
      bytes: reportedBytes(reported[3]),
      ...(workflowId === undefined ||
      !Number.isSafeInteger(revision) ||
      sha256 === undefined ||
      status === undefined
        ? {}
        : { workflow: { id: workflowId, revision, sha256, status } }),
    });
  }
  return artifacts;
}
