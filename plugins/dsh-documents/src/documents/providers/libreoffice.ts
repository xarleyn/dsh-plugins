/**
 * LibreOffice provider for DOCX → PDF and Word 97–2003 → DOCX.
 *
 * Two details matter beyond "call the converter":
 *
 * - every invocation gets its own `-env:UserInstallation` profile, because
 *   concurrent headless LibreOffice processes sharing one profile corrupt each
 *   other's state; the temp profile is removed afterwards on success and on
 *   failure alike;
 * - a conversion that produced no file, timed out, or died is reported as a
 *   failure of this step only. The orchestrator keeps whatever earlier steps
 *   already produced (§45).
 */

import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { sha256OfFile } from "../artifacts/store.js";
import { DocumentError } from "../errors.js";
import type {
  ConvertLegacyWordInput,
  ConvertPdfInput,
  ConvertedDocument,
  DocumentConverter,
} from "../types.js";
import { expectProcessOk, runProcess } from "./process.js";
import { backendInfo, parseVersionOutput, verifyOutput } from "./shared.js";
import { toFileUri } from "../security/paths.js";

export interface LibreOfficeProviderOptions {
  readonly executable: string;
  readonly timeoutMs: number;
  /** Directory the per-job profiles are created under (default: os temp). */
  readonly profileRoot?: string;
  /** Test seam: arguments placed before the provider's own argv. */
  readonly programPrefixArgs?: readonly string[];
  readonly versionProbe?: () => Promise<string | undefined>;
}

const VERSION_TIMEOUT_MS = 20_000;
const MAX_OUTPUT_BYTES = 4 * 1024 * 1024;
const LEGACY_WORD_PROFILE = `<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry">
  <item oor:path="/org.openoffice.Office.Common/Security/Scripting">
    <prop oor:name="DisableMacrosExecution" oor:op="fuse"><value>true</value></prop>
    <prop oor:name="DisableActiveContent" oor:op="fuse"><value>true</value></prop>
  </item>
  <item oor:path="/org.openoffice.Office.Writer/Content/Update">
    <prop oor:name="Link" oor:op="fuse"><value>2</value></prop>
    <prop oor:name="Field" oor:op="fuse"><value>false</value></prop>
    <prop oor:name="Chart" oor:op="fuse"><value>false</value></prop>
  </item>
</oor:items>`;

/** Flags that keep a headless conversion from touching shared user state. */
const HEADLESS_FLAGS: readonly string[] = [
  "--headless",
  "--invisible",
  "--norestore",
  "--nolockcheck",
  "--nodefault",
  "--nofirststartwizard",
  "--nologo",
];

export class LibreOfficePdfConverter implements DocumentConverter {
  readonly name = "libreoffice";
  private cachedVersion: Promise<string | undefined> | undefined;

  constructor(private readonly options: LibreOfficeProviderOptions) {}

  supports(source: string, target: string): boolean {
    return (
      (source === "docx" && target === "pdf") ||
      (source === "doc" && target === "docx")
    );
  }

  async version(): Promise<string | undefined> {
    this.cachedVersion ??= this.probeVersion();
    return await this.cachedVersion;
  }

  private async probeVersion(): Promise<string | undefined> {
    if (this.options.versionProbe !== undefined)
      return await this.options.versionProbe();
    try {
      const result = await runProcess(this.options.executable, ["--version"], {
        timeoutMs: VERSION_TIMEOUT_MS,
        maxStdoutBytes: 8 * 1024,
        backend: this.name,
        context: "reporting its version",
        ...(this.options.programPrefixArgs === undefined
          ? {}
          : { programPrefixArgs: this.options.programPrefixArgs }),
      });
      if (result.exitCode !== 0) return undefined;
      return parseVersionOutput(result.stdout, this.name);
    } catch {
      return undefined;
    }
  }

  async convert(
    input: ConvertPdfInput | ConvertLegacyWordInput,
  ): Promise<ConvertedDocument> {
    const outputDir = path.dirname(input.outputPath);
    const legacy = "targetFormat" in input;
    const context = legacy
      ? "converting Word 97–2003 to DOCX"
      : "converting DOCX to PDF";
    const profile = await mkdtemp(
      path.join(this.options.profileRoot ?? tmpdir(), "qa-libreoffice-"),
    );
    try {
      if (legacy) {
        const userProfile = path.join(profile, "user");
        await mkdir(userProfile);
        await writeFile(
          path.join(userProfile, "registrymodifications.xcu"),
          LEGACY_WORD_PROFILE,
        );
      }
      const argv = [
        ...HEADLESS_FLAGS,
        `-env:UserInstallation=${toFileUri(profile)}`,
        ...(legacy ? ["--infilter=MS Word 97"] : []),
        "--convert-to",
        legacy ? "docx:Office Open XML Text" : "pdf",
        "--outdir",
        outputDir,
        input.inputPath,
      ];
      const result = await runProcess(this.options.executable, argv, {
        cwd: input.workDir,
        timeoutMs: this.options.timeoutMs,
        maxStdoutBytes: MAX_OUTPUT_BYTES,
        backend: this.name,
        context,
        ...(input.signal === undefined ? {} : { signal: input.signal }),
        ...(this.options.programPrefixArgs === undefined
          ? {}
          : { programPrefixArgs: this.options.programPrefixArgs }),
      });
      expectProcessOk(result, {
        backend: this.name,
        context,
        fallbackCode: "CONVERSION_FAILED",
      });
      const produced = legacy
        ? input.outputPath
        : await this.locateOutput(outputDir, input.outputPath);
      const verified = await verifyOutput(
        produced,
        this.name,
        "CONVERSION_FAILED",
      );
      return {
        path: verified.path,
        size: verified.size,
        sha256: await sha256OfFile(verified.path),
        backend: backendInfo(this.name, await this.version()),
        warnings: [],
      };
    } finally {
      await rm(profile, { recursive: true, force: true }).catch(
        () => undefined,
      );
    }
  }

  /**
   * LibreOffice derives the output name from the input, so the expected path
   * is a prediction. When it is absent exactly one PDF in the output directory
   * is accepted; anything else is a failure rather than a guess.
   */
  private async locateOutput(
    outputDir: string,
    expected: string,
  ): Promise<string> {
    const details = await stat(expected).catch(() => undefined);
    if (details?.isFile() === true) return expected;
    const entries = await readdir(outputDir).catch(() => [] as string[]);
    const pdfs = entries.filter((entry) =>
      entry.toLowerCase().endsWith(".pdf"),
    );
    if (pdfs.length === 1) return path.join(outputDir, pdfs[0] ?? "");
    throw new DocumentError(
      "CONVERSION_FAILED",
      pdfs.length === 0
        ? "the PDF converter reported success but produced no PDF"
        : "the PDF converter produced an unexpected number of PDF files",
      { backend: this.name, details: { candidates: pdfs.length } },
    );
  }
}
