import { lstat, readFile, readdir } from "node:fs/promises";
import type { Dirent } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { defineTool } from "@deepseek-ai/dsh-tools";
import type { ToolDefinition } from "@deepseek-ai/dsh-tools";
import {
  CODE_SOURCE_PARAMETER,
  EMPTY_CODE_SOURCES,
  selectCodeSource,
  type CodeSourcesCatalog,
} from "@yadsh/dsh-plugin-kit/code-sources";
import { isDocumentationVersion } from "../shared/docs-version.js";
import { canonicalCandidate, pathIsInside } from "../user-workspace.js";

/**
 * `docs_search` and `docs_read` — the documentation surface of the QA catalog.
 *
 * A QA chat answers questions from the stand's documentation, and until now the
 * model had no tool that said where that documentation is: the path in a
 * reviewer's remark (`docs/platform/3.8/…`) was something the model had to
 * guess its way to with a glob sweep, and a miss read as "the document does
 * not exist" rather than "wrong tree". These two tools make the tree a
 * first-class surface. Both are read-only, both are fenced to the
 * documentation directory inside the calling chat's workspace
 * (`<session cwd>/docs`, the directory the stand publishes its documentation
 * into), and both name the documentation as what they search, so the tool
 * description itself answers "where do I look for documentation?".
 *
 * The tree is read as a shallow layout convention, not a schema: hits carry
 * the `version` and `module` parsed out of the path (`docs/<module>/<version>/…`)
 * so the model can stay inside one edition of one module, and the same two
 * names are accepted as filters. A path the convention does not describe is
 * still searched and still read — it simply carries no identity.
 *
 * A real corpus also carries its own working material: the stand publishes an
 * asset tree, inventories and triage notes beside the documents, under leading
 * underscores. None of that is what a question is asked about, and an inventory
 * names every module and version there is, so a walk that met it first spent the
 * whole answer on it. The walk therefore visits the documented modules first,
 * loose files next, and the underscored service material last — searched, but
 * never at the expense of the documents.
 *
 * Nothing here is destructive and building it registers nothing: like the rest
 * of the catalog these are side-effect-free definitions, and the workspace root
 * is read from `exec.agent` at call time.
 */

/** The documentation directory inside a chat workspace. */
export const QA_DOCS_DIRECTORY = "docs";

/** Search defaults and budgets, all fixed: a chat cannot raise them. */
export const QA_DOCS_SEARCH_DEFAULT_LIMIT = 8;
export const QA_DOCS_SEARCH_MAX_LIMIT = 40;
export const QA_DOCS_SEARCH_BYTE_BUDGET = 4_000;
export const QA_DOCS_READ_DEFAULT_LINES = 120;
export const QA_DOCS_READ_MAX_LINES = 400;

/** One file larger than this is not documentation a chat needs to search. */
const MAX_FILE_BYTES = 2 * 1024 * 1024;
/** Bound on how many documents one search reads. */
const MAX_FILES_SCANNED = 2_000;
/**
 * Bound on how many entries one walk may look at, so a corpus with a huge asset
 * tree cannot stall the turn even though nothing in it is read.
 */
const MAX_WALK_ENTRIES = 50_000;
/** A matched line is trimmed to this many characters before it is reported. */
const MAX_LINE_CHARS = 240;
/** Keep model-supplied regular expressions small enough to audit and execute. */
const MAX_QUERY_PATTERN_CHARS = 512;

/**
 * Extensions of material that is not documentation text: pictures, audio and
 * video, archives, office binaries, fonts. A published corpus keeps them beside
 * its prose — four fifths of the stand's own tree is images — and learning that
 * by reading each one spends a search's whole document budget before it reaches
 * a document. These are counted as skipped material, never as documents read.
 */
const NON_TEXT_EXTENSIONS = new Set([
  "avif",
  "bmp",
  "bz2",
  "class",
  "dll",
  "doc",
  "docx",
  "dylib",
  "eot",
  "exe",
  "flac",
  "gif",
  "gz",
  "heic",
  "ico",
  "jar",
  "jpeg",
  "jfif",
  "jpg",
  "m4a",
  "m4v",
  "mkv",
  "mov",
  "mp3",
  "mp4",
  "odp",
  "ods",
  "odt",
  "ogg",
  "otf",
  "pdf",
  "png",
  "ppt",
  "pptx",
  "rar",
  "sqlite",
  "svg",
  "tar",
  "tgz",
  "tif",
  "tiff",
  "ttf",
  "wav",
  "wasm",
  "webm",
  "webp",
  "woff",
  "woff2",
  "xls",
  "xlsx",
  "xz",
  "zip",
]);

const TEXT_DECODER = new TextDecoder("utf-8", { fatal: true });

/** Why a documentation tool refused a call. */
export type QaDocsRefusal =
  | "workspace-unavailable"
  | "docs-unavailable"
  | "invalid-request"
  | "outside-docs"
  | "symlink-escape"
  | "not-found"
  | "not-a-file"
  | "not-text";

/**
 * A typed refusal of one documentation call.
 *
 * The message is what the model reads. It names the reason in words and never
 * echoes an absolute host path, so a refusal cannot leak the deployment's
 * layout into the conversation.
 */
export class QaDocsError extends Error {
  constructor(
    readonly code: QaDocsRefusal,
    message: string,
    options: ErrorOptions = {},
  ) {
    super(message, options);
    this.name = "QaDocsError";
  }
}

const WORKSPACE_UNAVAILABLE =
  "the calling session's workspace root is not available to this execution, so the documentation tree cannot be located. Report that documentation is unavailable rather than guessing its contents.";
const DOCS_UNAVAILABLE = `this chat's workspace has no ${QA_DOCS_DIRECTORY}/ directory, so there is no documentation tree to read. Documentation is published there (${QA_DOCS_DIRECTORY}/<module>/<version>/…); if it is missing, ask the operator instead of substituting a memory or workspace search.`;
const DOCS_NOT_A_DIRECTORY = `the ${QA_DOCS_DIRECTORY}/ entry in this chat's workspace is not a real directory (it is a file or a link), and documentation is never followed through a link.`;
const DOCS_ESCAPE = `the ${QA_DOCS_DIRECTORY}/ directory resolves outside the calling chat's workspace, so the documentation tree is refused.`;
const INVALID_QUERY = "no query was given: pass the phrase to look for.";
const SIMPLE_QUERY_EXAMPLE =
  'Try a single word ({"query":"token"}) or an exact phrase ({"query":"token is issued"}). Spaces are literal.';
const INVALID_PATTERN = `the search query is not a valid regular expression. ${SIMPLE_QUERY_EXAMPLE} Escape punctuation that should be literal.`;
const UNSAFE_PATTERN =
  "the search query uses grouping or repetition, which this bounded search does not execute. Remove unescaped parentheses and quantifiers (*, +, ?, {n}, including .* and .+). Keep | alternatives of single keywords, character classes and anchors; | itself is supported. Escape punctuation that should be literal.";
const QUERY_TOO_LONG = `the search query is longer than ${MAX_QUERY_PATTERN_CHARS} characters. Narrow the regular expression and try again.`;
const OUTSIDE_DOCS = `this path resolves outside the documentation tree (${QA_DOCS_DIRECTORY}/) this stand reads. Documentation is only read where the stand publishes it; pass a path inside ${QA_DOCS_DIRECTORY}/.`;

/**
 * Refusals of a configured root. The operator named the path, so the message
 * names it too: a typo in a deployment file is not something the model can
 * diagnose from "documentation is unavailable".
 */
const configuredMissing = (root: string): string =>
  `this deployment publishes its documentation at ${root}, and nothing is there. Report that documentation is unavailable rather than guessing its contents.`;
const configuredNotADirectory = (root: string): string =>
  `this deployment publishes its documentation at ${root}, which is not a real directory (it is a file or a link), and documentation is never followed through a link.`;
const CONFIGURED_NOT_ABSOLUTE =
  "the configured documentation root is not an absolute path, so the documentation tree cannot be located. Report that documentation is unavailable rather than guessing its contents.";
const SYMLINK_ESCAPE =
  "this path leaves the documentation tree through a symbolic link, and links are not followed out of it.";
const NOT_FOUND =
  "no documentation file or directory exists at this path. Check the spelling against a path docs_search reported.";
const NOT_A_FILE =
  "this path is a directory, not a documentation file: pass the file to read, or use docs_search to find one.";
const NOT_TEXT =
  "this path does not read as UTF-8 text (or is larger than the readable limit), so it is not documentation this tool can return.";

/** The slice of the execution record these tool bodies read. */
interface QaDocsExecution {
  readonly agent?: {
    readonly session: {
      readonly header: {
        readonly cwd?: string;
      };
    };
  };
}

/**
 * Where this deployment publishes its documentation.
 *
 * A deployment that hands every chat its own workspace publishes documentation
 * inside it, and an empty `root` keeps that layout. One that publishes the
 * corpus once — outside every per-user directory — names it here, and the tools
 * read it exactly as they read a per-chat tree: same fence, same reported paths
 * (`docs/<module>/<version>/…`), only the directory that contains the tree
 * comes from configuration instead of from the calling chat.
 */
export interface QaDocsOptions {
  readonly codeSources?:
    | ((exec?: import("./code-files.js").CodeExecution) => CodeSourcesCatalog)
    | undefined;
  /** Absolute documentation root, or `""` for `<chat workspace>/docs`. */
  readonly root?: string;
  /**
   * Documentation version a search stays inside when the caller named neither
   * `version` nor `path`; `""` (the default) leaves every edition in scope. The
   * deployment sets it so a chat's questions do not have to carry the stand's
   * edition, and an explicit `version` or `path` still decides for itself.
   */
  readonly defaultVersion?: string;
}

/** The resolved documentation root of one call. */
export interface QaDocsRoot {
  /** Canonical directory the tree sits in: the chat's workspace, or the configured root's parent. */
  readonly workspace: string;
  /** Canonical directory documentation is read from. */
  readonly docs: string;
}

/**
 * Module/version identity parsed out of a documentation path.
 *
 * Both are optional and, when a path does not carry one, genuinely absent: the
 * catalog's output schema is read with `exactOptionalPropertyTypes`, so an
 * identity is spread into a report rather than written as `undefined`.
 */
export interface QaDocsIdentity {
  readonly version?: string;
  readonly module?: string;
}

/** One documentation match. */
export interface QaDocsHit extends QaDocsIdentity {
  /** Workspace-relative path, starting at `docs/`, with forward slashes. */
  readonly path: string;
  /** 1-based line number inside the file. */
  readonly line: number;
  /** The matched line, trimmed and bounded. */
  readonly text: string;
  readonly read: Pick<QaDocsReadRequest, "path"> & {
    readonly from: number;
    readonly source?: string;
  };
}

/** The outcome of one documentation search. */
export interface QaDocsSearchResult extends QaDocsIdentity {
  readonly source?: string;
  readonly query: string;
  /** The directory documentation is read from, relative to the workspace. */
  readonly root: string;
  readonly hits: QaDocsHit[];
  readonly truncated: boolean;
  readonly filesScanned: number;
  readonly skipped: number;
}

/** The outcome of one documentation read. */
export interface QaDocsReadResult extends QaDocsIdentity {
  readonly source?: string;
  readonly path: string;
  /** Actual read target, kept out of the model-facing rendering. */
  readonly absolutePath: string;
  readonly from: number;
  readonly to: number;
  readonly totalLines: number;
  readonly truncated: boolean;
  readonly text: string;
}

/**
 * The version one search runs under: the caller's own, the deployment's
 * default, or none.
 *
 * An explicit `version` is the model saying which edition it means. An explicit
 * `path` names a subtree the default has no business overriding — a corpus
 * scoped to `platform/3.5` stays reachable on a stand whose default is `3.8` —
 * so a call that named a path is left to that path alone.
 */
function versionFor(
  options: QaDocsOptions,
  args: {
    readonly version?: string | undefined;
    readonly path?: string | undefined;
  },
): string {
  const asked = (args.version ?? "").trim();
  if (asked !== "") return asked;
  if ((args.path ?? "").trim() !== "") return "";
  return (options.defaultVersion ?? "").trim();
}

function normalizeVersion(value: string): string {
  return value.toLowerCase().replace(/^v/u, "");
}

/**
 * Identity of one documentation path, read relative to the documentation root.
 *
 * The documented layout is `docs/<module>/<version>/…`: the version is the
 * first directory segment that parses as one (`3.8`, `v2`, `2024.1`), and the
 * module is the directory segment immediately before it. A path with no
 * version segment keeps its first directory segment as the module; a file
 * directly in `docs/` carries neither, and is still searched and read.
 */
export function docsIdentityOf(pathFromDocsRoot: string): QaDocsIdentity {
  const segments = pathFromDocsRoot
    .split(/[\\/]/u)
    .slice(0, -1)
    .filter((segment) => segment !== "");
  if (segments.length === 0) return identityOf(undefined, undefined);
  const versionIndex = segments.findIndex((segment) =>
    isDocumentationVersion(segment),
  );
  if (versionIndex === -1) return identityOf(undefined, segments[0]);
  return identityOf(
    segments[versionIndex],
    versionIndex > 0 ? segments[versionIndex - 1] : undefined,
  );
}

function identityOf(
  version: string | undefined,
  module: string | undefined,
): QaDocsIdentity {
  return {
    ...(version === undefined ? {} : { version }),
    ...(module === undefined ? {} : { module }),
  };
}

function versionMatches(identity: QaDocsIdentity, wanted: string): boolean {
  if (identity.version === undefined) return false;
  return normalizeVersion(identity.version) === normalizeVersion(wanted);
}

function moduleMatches(identity: QaDocsIdentity, wanted: string): boolean {
  if (identity.module === undefined) return false;
  return identity.module.toLowerCase() === wanted.toLowerCase();
}

/**
 * The canonical documentation root of one call.
 *
 * The root is a real directory inside the canonical workspace: a `docs` entry
 * that is a link or a file is refused rather than followed, because the fence
 * is the point of the tool and a link is how a fence is left.
 *
 * A deployment that names its corpus once (`QaDocsOptions.root`) skips the
 * per-chat lookup entirely — that layout is exactly why it configures the root —
 * and is held to the same rules: absolute, a real directory, no links.
 */
export async function docsRootOf(
  exec: QaDocsExecution,
  options: QaDocsOptions = {},
): Promise<QaDocsRoot> {
  const configured = (options.root ?? "").trim();
  if (configured !== "") return await configuredDocsRoot(configured);
  const cwd = exec.agent?.session.header.cwd;
  if (typeof cwd !== "string" || cwd.trim() === "") {
    throw new QaDocsError("workspace-unavailable", WORKSPACE_UNAVAILABLE);
  }
  let workspace: string;
  try {
    workspace = canonicalCandidate(cwd);
  } catch {
    throw new QaDocsError("workspace-unavailable", WORKSPACE_UNAVAILABLE);
  }
  const candidate = join(workspace, QA_DOCS_DIRECTORY);
  const entry = await lstat(candidate).catch(
    (error: unknown): NodeJS.ErrnoException => error as NodeJS.ErrnoException,
  );
  if (entry instanceof Error) {
    if (entry.code === "ENOENT") {
      throw new QaDocsError("docs-unavailable", DOCS_UNAVAILABLE);
    }
    throw new QaDocsError("workspace-unavailable", WORKSPACE_UNAVAILABLE);
  }
  if (entry.isSymbolicLink() || !entry.isDirectory()) {
    throw new QaDocsError("docs-unavailable", DOCS_NOT_A_DIRECTORY);
  }
  let docs: string;
  try {
    docs = canonicalCandidate(candidate);
  } catch {
    throw new QaDocsError("workspace-unavailable", WORKSPACE_UNAVAILABLE);
  }
  if (!pathIsInside(docs, workspace)) {
    throw new QaDocsError("symlink-escape", DOCS_ESCAPE);
  }
  return { workspace, docs };
}

/**
 * The documentation root a deployment named.
 *
 * The parent directory plays the part the chat's workspace plays in the
 * per-chat layout: `docs/`-relative reporting, the fence and every path rule
 * below are unchanged, so a configured corpus is read by the same rules as a
 * published-into-the-workspace one.
 */
async function configuredDocsRoot(configured: string): Promise<QaDocsRoot> {
  if (!isAbsolute(configured)) {
    throw new QaDocsError("docs-unavailable", CONFIGURED_NOT_ABSOLUTE);
  }
  const entry = await lstat(configured).catch(
    (error: unknown): NodeJS.ErrnoException => error as NodeJS.ErrnoException,
  );
  if (entry instanceof Error) {
    if (entry.code === "ENOENT") {
      throw new QaDocsError("docs-unavailable", configuredMissing(configured));
    }
    throw new QaDocsError("workspace-unavailable", WORKSPACE_UNAVAILABLE);
  }
  if (entry.isSymbolicLink() || !entry.isDirectory()) {
    throw new QaDocsError(
      "docs-unavailable",
      configuredNotADirectory(configured),
    );
  }
  let docs: string;
  try {
    docs = canonicalCandidate(configured);
  } catch {
    throw new QaDocsError("workspace-unavailable", WORKSPACE_UNAVAILABLE);
  }
  return { workspace: dirname(docs), docs };
}

/** One documentation target: canonical, and inside the documentation root. */
interface QaDocsTarget {
  readonly absolute: string;
  readonly pathFromDocs: string;
}

/**
 * Resolve one tool path against the documentation root.
 *
 * A path starting with `docs/` is read relative to the workspace; anything
 * else is read relative to the documentation directory. Both spellings are
 * ones the model already sees: `docs_search` reports the first, and a
 * reviewer's remark uses it too.
 */
async function docsTargetOf(
  root: QaDocsRoot,
  input: string,
): Promise<QaDocsTarget> {
  const trimmed = input.trim();
  if (trimmed === "") {
    throw new QaDocsError("outside-docs", OUTSIDE_DOCS);
  }
  const absoluteInput = isAbsolute(trimmed);
  const normalized = trimmed.replace(/\\/gu, "/").replace(/^\.\//u, "");
  // `docs/` is the stable public spelling, not necessarily the configured
  // directory's basename. Resolve both accepted spellings from the canonical
  // root itself so `/srv/published-corpus` still reads `docs/module/file.md`.
  const relativeInput =
    normalized === QA_DOCS_DIRECTORY
      ? ""
      : normalized.startsWith(`${QA_DOCS_DIRECTORY}/`)
        ? normalized.slice(QA_DOCS_DIRECTORY.length + 1)
        : normalized;
  const spelled = absoluteInput
    ? resolve(trimmed)
    : resolve(root.docs, relativeInput);
  if (!pathIsInside(spelled, root.docs)) {
    throw new QaDocsError("outside-docs", OUTSIDE_DOCS);
  }
  let canonical: string;
  try {
    canonical = canonicalCandidate(spelled);
  } catch {
    throw new QaDocsError("outside-docs", OUTSIDE_DOCS);
  }
  if (!pathIsInside(canonical, root.docs)) {
    throw new QaDocsError("symlink-escape", SYMLINK_ESCAPE);
  }
  return { absolute: canonical, pathFromDocs: relative(root.docs, canonical) };
}

/** A workspace-relative report path: `docs/<…>` with forward slashes. */
function reportPath(pathFromDocsRoot: string): string {
  return [QA_DOCS_DIRECTORY, ...pathFromDocsRoot.split(/[\\/]/u)]
    .filter((segment) => segment !== "")
    .join("/");
}

/**
 * The lines of one documentation file.
 *
 * A file that is missing is a plain error, not an empty read: the model has to
 * know that the path is wrong rather than believe a document is empty.
 * @throws QaDocsError with `not-found` or `not-text`.
 */
async function readDocLines(absolute: string): Promise<readonly string[]> {
  const bytes = await readFile(absolute).catch((): undefined => undefined);
  if (bytes === undefined) {
    throw new QaDocsError("not-found", NOT_FOUND);
  }
  if (bytes.byteLength > MAX_FILE_BYTES) {
    throw new QaDocsError("not-text", NOT_TEXT);
  }
  let text: string;
  try {
    text = TEXT_DECODER.decode(bytes);
  } catch {
    throw new QaDocsError("not-text", NOT_TEXT);
  }
  if (text.includes("\u0000")) {
    throw new QaDocsError("not-text", NOT_TEXT);
  }
  const lines = text.split(/\r?\n/u);
  // A file that ends with a newline has no trailing empty line of its own.
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

function boundedLine(line: string): string {
  const trimmed = line.trim();
  return trimmed.length > MAX_LINE_CHARS
    ? `${trimmed.slice(0, MAX_LINE_CHARS)}…`
    : trimmed;
}

function clamp(value: number | undefined, low: number, high: number): number {
  if (value === undefined || !Number.isFinite(value)) return low;
  return Math.min(Math.max(Math.trunc(value), low), high);
}

/**
 * Accept the linear subset this tool documents: literals, escapes,
 * alternatives, character classes, dot and anchors. JavaScript regular
 * expressions have no execution timeout, so grouping and repetition are
 * rejected before compilation instead of letting a model-supplied nested
 * quantifier block the Host on a long documentation line.
 */
function unsafeSearchToken(query: string): string | undefined {
  let escaped = false;
  let inClass = false;
  for (const character of query) {
    if (escaped) {
      escaped = false;
      continue;
    }
    if (character === "\\") {
      escaped = true;
      continue;
    }
    if (character === "[") {
      inClass = true;
      continue;
    }
    if (character === "]" && inClass) {
      inClass = false;
      continue;
    }
    if (!inClass && "()*+?{}".includes(character)) return character;
  }
  return undefined;
}

export interface QaDocsSearchRequest {
  readonly query: string;
  readonly source?: string | undefined;
  readonly version?: string | undefined;
  readonly module?: string | undefined;
  readonly path?: string | undefined;
  readonly limit?: number | undefined;
}

/** How the walk of a documentation tree should continue. */
type VisitOutcome = "continue" | "stop" | "skip";

interface VisitResult {
  readonly filesScanned: number;
  readonly skipped: number;
  readonly stopped: boolean;
}

/**
 * Whether a name is the corpus's own working material: the asset tree, the
 * inventories, the triage notes and anything else a publisher underscored or
 * dotted.
 */
function isServiceName(name: string): boolean {
  return name.startsWith("_") || name.startsWith(".");
}

/** Whether any segment of a path is such material. */
function isServicePath(pathFromDocs: string): boolean {
  return pathFromDocs.split(/[\\/]/u).some(isServiceName);
}

/**
 * How the entries of one directory are ordered: documents before service
 * material.
 *
 * A corpus keeps its own working material beside the documents, and the stand's
 * names it with a leading underscore. Name order puts that material first (`_`
 * sorts before letters), which is exactly where a bounded answer must not spend
 * itself: an inventory names every module and version the corpus has, so it
 * matches the question and consumes the budget before a document is opened.
 * Module directories come first, then loose files at the same level, then
 * everything underscored or dotted — which is still searched, just after the
 * documentation. Material inside a service directory stays service material,
 * however its own entries are named.
 */
function entryRank(parentIsService: boolean, entry: Dirent): number {
  if (parentIsService || isServiceName(entry.name)) return 2;
  return entry.isDirectory() ? 0 : 1;
}

function entryComparator(parentIsService: boolean) {
  return (left: Dirent, right: Dirent): number => {
    const rank =
      entryRank(parentIsService, left) - entryRank(parentIsService, right);
    if (rank !== 0) return rank;
    return left.name < right.name ? -1 : left.name > right.name ? 1 : 0;
  };
}

/**
 * Which queued directory the walk opens next.
 *
 * Rank and path decide, not the order directories happened to be queued in: the
 * corpus's own `_meta` at the top of the tree must not be read before a
 * documented module's edition one level below it, which is what a breadth-first
 * queue did — the inventories answered every question about the product before
 * a document was reached.
 */
function scopeComparator(left: QaDocsTarget, right: QaDocsTarget): number {
  const rank =
    Number(isServicePath(left.pathFromDocs)) -
    Number(isServicePath(right.pathFromDocs));
  if (rank !== 0) return rank;
  if (left.pathFromDocs === right.pathFromDocs) return 0;
  return left.pathFromDocs < right.pathFromDocs ? -1 : 1;
}

/**
 * Whether a name is material the walk never reads: pictures, media, archives,
 * office binaries and fonts, recognised by extension.
 */
function isNonTextName(name: string): boolean {
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return false;
  return NON_TEXT_EXTENSIONS.has(name.slice(dot + 1).toLowerCase());
}

/**
 * Visit every documentation file of one target, in walk order.
 *
 * Symbolic links are counted as skipped and never followed. A file the caller's
 * scope excludes is neither read nor counted, and material that is not text is
 * counted as skipped rather than read, so the document budget below is spent on
 * documents. The visitor returns `stop` to end the walk, which is how the output
 * budget ends it early.
 */
async function visitDocumentation(
  target: QaDocsTarget,
  accept: (pathFromDocs: string) => boolean,
  descend: (pathFromDocs: string) => boolean,
  visit: (
    file: string,
    pathFromDocs: string,
    explicit: boolean,
  ) => Promise<VisitOutcome>,
): Promise<VisitResult> {
  let filesScanned = 0;
  let entriesSeen = 0;
  let skipped = 0;
  const info = await lstat(target.absolute).catch((): undefined => undefined);
  if (info === undefined) {
    throw new QaDocsError("not-found", NOT_FOUND);
  }
  if (info.isFile()) {
    // A path the caller named explicitly is read as it is: out of scope means
    // no hits, not a refusal, and the refusal it may get comes from the reader.
    if (!accept(target.pathFromDocs)) {
      return { filesScanned, skipped, stopped: false };
    }
    return {
      filesScanned: 1,
      skipped,
      stopped:
        (await visit(target.absolute, target.pathFromDocs, true)) === "stop",
    };
  }
  if (!info.isDirectory()) {
    throw new QaDocsError("not-found", NOT_FOUND);
  }
  const pending: QaDocsTarget[] = [target];
  while (pending.length > 0) {
    // Ranked by path, so the queue's order is the walk's order.
    pending.sort(scopeComparator);
    const scope = pending.shift()!;
    const serviceScope = isServicePath(scope.pathFromDocs);
    const entries = await readdir(scope.absolute, {
      withFileTypes: true,
    }).catch(() => []);
    entries.sort(entryComparator(serviceScope));
    for (const entry of entries) {
      const child = join(scope.absolute, entry.name);
      const pathFromDocs = join(scope.pathFromDocs, entry.name);
      if (entry.isSymbolicLink()) {
        entriesSeen += 1;
        if (entriesSeen > MAX_WALK_ENTRIES) {
          return { filesScanned, skipped, stopped: true };
        }
        skipped += 1;
        continue;
      }
      if (entry.isDirectory()) {
        if (!descend(pathFromDocs)) continue;
        entriesSeen += 1;
        if (entriesSeen > MAX_WALK_ENTRIES) {
          return { filesScanned, skipped, stopped: true };
        }
        pending.push({ absolute: child, pathFromDocs });
        continue;
      }
      if (!entry.isFile()) continue;
      if (!accept(pathFromDocs)) continue;
      entriesSeen += 1;
      if (entriesSeen > MAX_WALK_ENTRIES) {
        return { filesScanned, skipped, stopped: true };
      }
      if (isNonTextName(entry.name)) {
        skipped += 1;
        continue;
      }
      filesScanned += 1;
      if (filesScanned > MAX_FILES_SCANNED) {
        return { filesScanned, skipped, stopped: true };
      }
      const outcome = await visit(child, pathFromDocs, false);
      if (outcome === "stop") {
        return { filesScanned, skipped, stopped: true };
      }
      if (outcome === "skip") skipped += 1;
    }
  }
  return { filesScanned, skipped, stopped: false };
}

/**
 * Search the documentation tree of one chat workspace.
 *
 * Matching uses one case-insensitive, grep-style regular expression, line by
 * line: a hit is a line, not a file, so the caller can cite it. The result is bounded twice —
 * by `limit` hits and by the byte budget of the rendered report — and reports
 * which bound cut it short instead of silently dropping matches.
 * @throws QaDocsError when the tree is missing, the scope path is wrong, or the query is empty.
 */
export async function searchDocumentation(
  root: QaDocsRoot,
  request: QaDocsSearchRequest,
): Promise<QaDocsSearchResult> {
  const query = request.query.trim();
  if (query === "") {
    throw new QaDocsError("invalid-request", INVALID_QUERY);
  }
  if (query.length > MAX_QUERY_PATTERN_CHARS) {
    throw new QaDocsError("invalid-request", QUERY_TOO_LONG);
  }
  const unsafeToken = unsafeSearchToken(query);
  if (unsafeToken !== undefined) {
    throw new QaDocsError(
      "invalid-request",
      `${UNSAFE_PATTERN} Rejected token: ${JSON.stringify(unsafeToken)}. ${SIMPLE_QUERY_EXAMPLE}`,
    );
  }
  let pattern: RegExp;
  try {
    pattern = new RegExp(query, "iu");
  } catch {
    throw new QaDocsError("invalid-request", INVALID_PATTERN);
  }
  const limit = clamp(
    request.limit ?? QA_DOCS_SEARCH_DEFAULT_LIMIT,
    1,
    QA_DOCS_SEARCH_MAX_LIMIT,
  );
  const version = request.version?.trim() ?? "";
  const module = request.module?.trim() ?? "";
  const scope =
    request.path === undefined || request.path.trim() === ""
      ? { absolute: root.docs, pathFromDocs: "" }
      : await docsTargetOf(root, request.path);
  const hits: QaDocsHit[] = [];
  let usedBytes = 0;
  let truncated = false;
  const wanted = (pathFromDocs: string): boolean => {
    const identity = docsIdentityOf(pathFromDocs);
    if (version !== "" && !versionMatches(identity, version)) return false;
    if (module !== "" && !moduleMatches(identity, module)) return false;
    return true;
  };
  const wantedScope = (pathFromDocs: string): boolean => {
    // `docsIdentityOf` expects a file path. A synthetic leaf makes the current
    // directory participate as a scope while still allowing an ancestor that
    // has not reached its module/version segment yet.
    const identity = docsIdentityOf(join(pathFromDocs, "__scope__"));
    if (
      version !== "" &&
      identity.version !== undefined &&
      !versionMatches(identity, version)
    ) {
      return false;
    }
    if (
      module !== "" &&
      identity.module !== undefined &&
      !moduleMatches(identity, module)
    ) {
      return false;
    }
    return true;
  };
  const visit = async (
    file: string,
    pathFromDocs: string,
    explicit: boolean,
  ): Promise<VisitOutcome> => {
    let lines: readonly string[];
    try {
      lines = await readDocLines(file);
    } catch (error) {
      // A file the walk merely met — binary, unreadable, gone — is skipped;
      // a path the caller named explicitly gets the honest refusal.
      if (explicit) throw error;
      return "skip";
    }
    const identity = docsIdentityOf(pathFromDocs);
    for (const [index, line] of lines.entries()) {
      pattern.lastIndex = 0;
      if (!pattern.test(line)) continue;
      const path = reportPath(pathFromDocs);
      const lineNumber = index + 1;
      const hit: QaDocsHit = {
        path,
        line: lineNumber,
        text: boundedLine(line),
        read: {
          path,
          from: lineNumber,
          ...(request.source === undefined ? {} : { source: request.source }),
        },
        ...identity,
      };
      const size = Buffer.byteLength(renderDocsHit(hit)) + 1;
      if (
        hits.length >= limit ||
        usedBytes + size > QA_DOCS_SEARCH_BYTE_BUDGET
      ) {
        truncated = true;
        return "stop";
      }
      hits.push(hit);
      usedBytes += size;
    }
    return "continue";
  };
  const walk = await visitDocumentation(scope, wanted, wantedScope, visit);
  return {
    ...identityOf(
      version === "" ? undefined : version,
      module === "" ? undefined : module,
    ),
    query,
    root: QA_DOCS_DIRECTORY,
    hits,
    truncated: truncated || walk.stopped,
    filesScanned: walk.filesScanned,
    skipped: walk.skipped,
  };
}

export interface QaDocsReadRequest {
  readonly path: string;
  readonly from?: number | undefined;
  readonly lines?: number | undefined;
}

/**
 * Read one window of one documentation file of a chat workspace.
 * @throws QaDocsError when the path is outside the tree, missing, a directory, or not text.
 */
export async function readDocumentation(
  root: QaDocsRoot,
  request: QaDocsReadRequest,
): Promise<QaDocsReadResult> {
  const target = await docsTargetOf(root, request.path);
  const info = await lstat(target.absolute).catch((): undefined => undefined);
  if (info === undefined) {
    throw new QaDocsError("not-found", NOT_FOUND);
  }
  if (info.isDirectory()) {
    throw new QaDocsError("not-a-file", NOT_A_FILE);
  }
  if (!info.isFile()) {
    throw new QaDocsError("not-found", NOT_FOUND);
  }
  const lines = await readDocLines(target.absolute);
  const from = Math.max(1, Math.trunc(request.from ?? 1) || 1);
  const window = clamp(
    request.lines ?? QA_DOCS_READ_DEFAULT_LINES,
    1,
    QA_DOCS_READ_MAX_LINES,
  );
  const to = Math.min(from + window - 1, lines.length);
  return {
    ...docsIdentityOf(target.pathFromDocs),
    path: reportPath(target.pathFromDocs),
    from,
    absolutePath: target.absolute,
    to,
    totalLines: lines.length,
    truncated: to < lines.length || from > 1,
    text: lines.slice(from - 1, Math.max(to, from - 1)).join("\n"),
  };
}

/**
 * The facets an answer ran under, as one leading-space clause the callers
 * interpolate. `note` rides beside them in a report's header — never on a hit's
 * own label, where it would repeat on every line.
 */
function filtersOf(identity: QaDocsIdentity, note = ""): string {
  const parts: string[] = [];
  if (identity.version !== undefined && identity.version !== "") {
    parts.push(`version ${identity.version}`);
  }
  if (identity.module !== undefined && identity.module !== "") {
    parts.push(`module ${identity.module}`);
  }
  const facets = parts.join(", ");
  const described =
    note === "" ? facets : facets === "" ? note : `${facets}, ${note}`;
  return described === "" ? "" : ` (${described})`;
}

function identityLabel(identity: QaDocsIdentity): string {
  return filtersOf(identity);
}

function renderDocsHit(hit: QaDocsHit): string {
  return `  ${hit.path}:${hit.line}${identityLabel(hit)} ${hit.text}\n  docs_read ${JSON.stringify(hit.read)}`;
}

/**
 * `docs_search` — the catalog's documentation search.
 *
 * The description is part of the tool's job: it states that documentation is
 * read here, from `docs/`, and that memory is not a documentation source. The
 * version/module facets exist so a model that has been told "3.8" stops
 * sweeping the whole tree.
 */
export function createDocsSearchTool(
  options: QaDocsOptions = {},
): ToolDefinition {
  return defineTool({
    name: "docs_search",
    description: `Search the stand's documentation, which lives ${docsLayout(options)}. Use it for published product facts and procedures. Verify memory leads against this corpus. Query is a case-insensitive, safe grep-style regular expression. Use single keywords or alternatives such as \`brigadir|brigada\`. Grouping and repetition are refused to keep execution bounded. Narrow by version, module or path. Open a hit with docs_read using the arguments printed under it (the hit's read object). A truncated result is partial.${defaultVersionNote(options)}`,
    parameters: {
      source: CODE_SOURCE_PARAMETER,
      query: {
        type: "string",
        required: true,
        description:
          "Case-insensitive safe grep-style regular expression matched inside single lines, e.g. `brigadir|brigada`. Spaces are literal; use `|` for alternatives. Grouping and repetition are not accepted.",
      },
      version: {
        type: "string",
        description:
          "Keep only documentation from this version, e.g. `3.8` (the directory segment the path carries).",
      },
      module: {
        type: "string",
        description:
          "Keep only documentation from this module, e.g. `platform` (the directory segment before the version).",
      },
      path: {
        type: "string",
        description: `Narrow the search to one subtree, e.g. \`${QA_DOCS_DIRECTORY}/platform/3.8\`, \`platform/3.8\`, or an absolute path inside the configured documentation root.`,
      },
      limit: {
        type: "number",
        description: `Maximum hits to return (default ${QA_DOCS_SEARCH_DEFAULT_LIMIT}, at most ${QA_DOCS_SEARCH_MAX_LIMIT}).`,
      },
    },
    output: {
      schema: {
        type: "object",
        additionalProperties: false,
        properties: {
          source: { type: "string" },
          query: { type: "string", required: true },
          root: { type: "string", required: true },
          hits: {
            type: "array",
            required: true,
            items: {
              type: "object",
              additionalProperties: false,
              properties: {
                path: { type: "string", required: true },
                line: { type: "number", required: true },
                text: { type: "string", required: true },
                read: {
                  type: "object",
                  required: true,
                  additionalProperties: false,
                  properties: {
                    path: { type: "string", required: true },
                    from: { type: "number", required: true },
                    source: { type: "string" },
                  },
                },
                version: { type: "string" },
                module: { type: "string" },
              },
            },
          },
          truncated: { type: "boolean", required: true },
          filesScanned: { type: "integer", required: true },
          skipped: { type: "integer", required: true },
          // A search answers with the facets it ran under, so a filtered result
          // says which edition of which module it is speaking about.
          version: { type: "string" },
          module: { type: "string" },
        },
      },
      render: (args, value) => {
        const result = value as QaDocsSearchResult;
        const filters = filtersOf(
          result,
          defaultedVersion(options, args) ? "the stand's default" : "",
        );
        if (result.hits.length === 0) {
          return [
            {
              type: "text",
              text: `${result.source === undefined ? "" : `[${result.source}] `}No documentation under ${QA_DOCS_DIRECTORY}/ matches "${result.query}"${filters} (${result.filesScanned} file(s) scanned). Try another phrase, or widen version/module/path.`,
            },
          ];
        }
        const lines = [
          `${result.source === undefined ? "" : `[${result.source}] `}${result.hits.length} match(es) for "${result.query}" in ${QA_DOCS_DIRECTORY}/${filters === "" ? "" : filters} (${result.filesScanned} file(s) scanned)${result.truncated ? " — truncated, narrow with version, module or path" : ""}:`,
        ];
        for (const hit of result.hits) lines.push(renderDocsHit(hit));
        return [{ type: "text", text: lines.join("\n") }];
      },
    },
    execute: async (args, exec) => {
      const root = await docsRootOf(exec as QaDocsExecution, options);
      // An explicit edition or path retains the existing override contract.
      // A named source must agree with an explicitly requested edition.
      const useSource =
        args.source !== undefined ||
        (!(args.version ?? "").trim() && !(args.path ?? "").trim());
      const source = useSource
        ? selectCodeSource(
            options.codeSources?.(exec) ?? EMPTY_CODE_SOURCES,
            args.source,
          )
        : undefined;
      if (args.source !== undefined && source?.docsVersion === undefined)
        throw new Error(
          "Selected source has no docsVersion mapping; pass version or path without source.",
        );
      if (
        source?.docsVersion !== undefined &&
        (args.version ?? "").trim() !== "" &&
        !versionMatches({ version: args.version! }, source.docsVersion)
      )
        throw new Error(
          "source and version select different documentation editions.",
        );
      const result = await searchDocumentation(root, {
        query: args.query,
        source: source?.docsVersion === undefined ? undefined : source.id,
        version: source?.docsVersion ?? versionFor(options, args),
        module: args.module,
        path: args.path,
        limit: args.limit,
      });
      return {
        ...result,
        ...(source?.docsVersion === undefined ? {} : { source: source.id }),
      };
    },
  });
}

/**
 * Whether the version in an answer is the deployment's default rather than one
 * the caller named — the difference between "I looked in 3.8" and "the stand
 * looked in 3.8", which the report has to keep.
 */
function defaultedVersion(options: QaDocsOptions, args: unknown): boolean {
  const request = (args ?? {}) as {
    readonly source?: unknown;
    readonly version?: unknown;
    readonly path?: unknown;
  };
  if (typeof request.source === "string") return false;
  const asked = request.version;
  if (typeof asked === "string" && asked.trim() !== "") return false;
  if (typeof request.path === "string" && request.path.trim() !== "") {
    return false;
  }
  return (options.defaultVersion ?? "").trim() !== "";
}

/**
 * The sentence that tells the model which edition a search it did not scope
 * itself will stay inside. Without it the model reads a filtered answer as the
 * whole corpus and reports a missing document rather than a narrowed search.
 */
function defaultVersionNote(options: QaDocsOptions): string {
  const version = (options.defaultVersion ?? "").trim();
  if (options.codeSources !== undefined)
    return " A selected or default code source's docsVersion takes precedence over the stand's documentation fallback. Call code_sources for the current mapping. Pass version or path without source to override source selection.";
  return version === ""
    ? ""
    : ` This stand documents version ${version} by default: a search without version and without path stays inside that edition, and pass version or path to look at another one.`;
}

/**
 * How the tool description names the tree: the model has to know where the
 * documentation is before it decides to look, and a configured corpus is named
 * by the stand rather than by the chat, so the sentence differs.
 */
function docsLayout(options: QaDocsOptions): string {
  const root = (options.root ?? "").trim();
  return root === ""
    ? `in the ${QA_DOCS_DIRECTORY}/ directory of this chat's workspace`
    : `in the ${QA_DOCS_DIRECTORY}/ tree this stand publishes (reported as ${QA_DOCS_DIRECTORY}/<module>/<version>/…)`;
}

/** `docs_read` — open one documentation file at a bounded window of lines. */
export function createDocsReadTool(
  options: QaDocsOptions = {},
): ToolDefinition {
  return defineTool({
    name: "docs_read",
    description: `Read one documentation file of the stand's documentation, which lives ${docsLayout(options)}, at a bounded window of lines. Use it after docs_search reports a path, to read the passage a hit belongs to. Only files inside ${QA_DOCS_DIRECTORY}/ can be read; directories, paths outside the tree and paths that leave it through a symbolic link are refused with the reason.`,
    parameters: {
      source: {
        ...CODE_SOURCE_PARAMETER,
        description:
          "Optional source id from the same docs_search response as the file path. Omit if search returned no source; the file path then selects the edition.",
      },
      path: {
        type: "string",
        required: true,
        description: `Copy the file path from docs_search unchanged, e.g. ${QA_DOCS_DIRECTORY}/platform/2.0/guide.md. Set from to the hit's line. Set source only when the search returned a source id. Corpus-relative paths and absolute paths inside the configured documentation root also work.`,
      },
      from: {
        type: "number",
        description: "First line to read, 1-based (default 1).",
      },
      lines: {
        type: "number",
        description: `How many lines to read (default ${QA_DOCS_READ_DEFAULT_LINES}, at most ${QA_DOCS_READ_MAX_LINES}).`,
      },
    },
    output: {
      schema: {
        type: "object",
        additionalProperties: false,
        properties: {
          source: { type: "string" },
          path: { type: "string", required: true },
          from: { type: "number", required: true },
          absolutePath: { type: "string", required: true },
          to: { type: "number", required: true },
          totalLines: { type: "number", required: true },
          truncated: { type: "boolean", required: true },
          text: { type: "string", required: true },
          version: { type: "string" },
          module: { type: "string" },
        },
      },
      presentationMeta: (_args, value) => ({
        path: value.absolutePath,
        aliases: [value.path],
        offset: value.from,
        totalLines: value.totalLines,
        truncated: value.truncated,
        lang: "md",
        lines: value.text.split("\n").map((text, index) => ({
          number: value.from + index,
          text,
        })),
      }),
      render: (_args, value) => {
        const result = value as QaDocsReadResult;
        const lines = [
          `${result.source === undefined ? "" : `[${result.source}] `}${result.path} (lines ${result.from}–${result.to} of ${result.totalLines}${identityLabel(result)})${result.truncated ? " — window truncated, read on with from" : ""}:`,
        ];
        result.text.split("\n").forEach((line, index) => {
          lines.push(`${result.from + index}  ${line}`);
        });
        if (result.text.includes("_assets/")) {
          lines.push(
            `File for resolving relative image links: ${result.absolutePath}`,
          );
        }
        return [{ type: "text", text: lines.join("\n") }];
      },
    },
    execute: async (args, exec) => {
      const root = await docsRootOf(exec as QaDocsExecution, options);
      const catalog = options.codeSources?.(exec) ?? EMPTY_CODE_SOURCES;
      const source =
        args.source !== undefined ||
        catalog.defaultSource ||
        catalog.entries.length === 1
          ? selectCodeSource(catalog, args.source)
          : undefined;
      if (args.source !== undefined && source?.docsVersion === undefined)
        throw new Error(
          "Selected source has no docsVersion mapping; read the explicit path without source.",
        );
      const result = await readDocumentation(root, {
        path: args.path,
        from: args.from,
        lines: args.lines,
      });
      // A hit from a search scoped by path or version can have no source ID.
      // Its exact path selects the edition unless the caller names a source.
      const matchesSource =
        source?.docsVersion !== undefined &&
        versionMatches(result, source.docsVersion);
      if (args.source !== undefined && !matchesSource)
        throw new Error(
          "Documentation path does not belong to the explicit source's edition. Reuse the source and path from the same search hit, or pass the exact documentation path alone for an explicit edition lookup.",
        );
      return {
        ...result,
        ...(source === undefined || !matchesSource
          ? {}
          : { source: source.id }),
      };
    },
  });
}
