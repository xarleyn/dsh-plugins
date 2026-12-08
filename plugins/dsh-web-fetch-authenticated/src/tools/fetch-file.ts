/**
 * Authenticated arbitrary-file download. The bytes follow the same rule,
 * credential, DNS and redirect pipeline as `web_fetch`, then land in the
 * Host's immutable attachment store. The model receives a durable file block,
 * never a bearer URL or a caller-selected host path.
 * @module tools/fetch-file
 */

import type {
  AttachmentStore,
  FileAttachmentRef,
} from "@deepseek-ai/dsh-attachment";
import type {} from "@deepseek-ai/dsh-llm";
import {
  defineTool,
  type ToolDefinition,
  type ToolRunContext,
} from "@deepseek-ai/dsh-tools";
import type { FetchedFile } from "../provider.js";

export const FETCH_FILE_TOOL_NAME = "web_fetch_file";

export interface FileDownloader {
  fetchFile(
    request: { readonly url: string },
    options: { readonly signal?: AbortSignal },
  ): Promise<FetchedFile>;
}

export interface FetchFileToolOptions {
  readonly downloader: FileDownloader;
  readonly attachments: AttachmentStore;
  readonly documentInputPath?: (
    sessionId: string,
    file: string,
  ) => string | undefined;
}

export function createFetchFileTool(
  options: FetchFileToolOptions,
): ToolDefinition {
  return defineTool({
    name: FETCH_FILE_TOOL_NAME,
    description:
      "Download almost any successful response through the deployment's authenticated web rules and store its exact bytes as a durable file. " +
      "Use it for Jira/Confluence attachments, PDF and Office files, spreadsheets, presentations, archives, logs, JSON/XML/HTML pages, and other binary content. " +
      "Prefer web_fetch when readable page text is enough, and web_fetch_image when the model must inspect a PNG/JPEG/WebP/GIF visually.",
    parameters: {
      url: {
        type: "string",
        required: true,
        description:
          "Absolute URL to download. It must match an enabled authenticated-fetch rule and remains subject to that rule's network, redirect and response-size limits.",
      },
    },
    output: {
      schema: {
        type: "object",
        additionalProperties: false,
        properties: {
          url: { type: "string", required: true },
          mediaType: { type: "string", required: true },
          bytes: { type: "integer", required: true },
          name: { type: "string", required: true },
          readPath: { type: "string" },
          ownerSession: { type: "string" },
          attachment: {
            type: "object",
            required: true,
            additionalProperties: true,
          },
        },
      },
      presentationMeta: (_args, value) =>
        value.ownerSession === undefined
          ? null
          : {
              qaDownloadedFile: {
                sessionId: value.ownerSession,
                attachment: value.attachment,
              },
            },
      render: (_args, value) => [
        {
          type: "text",
          text: `Downloaded ${value.mediaType} (${value.bytes} bytes) from ${value.url} as "${value.name}". ${value.readPath === undefined ? "The attached file is immutable and available through its read-only projected path." : `Use ${JSON.stringify({ file: value.readPath })} with the appropriate document reader, for example spreadsheet_inspect for a workbook.`}`,
        },
        {
          type: "file",
          attachment: value.attachment as unknown as FileAttachmentRef,
        },
      ],
    },
    isConcurrencySafe: () => true,
    async execute(args: { url: string }, exec: ToolRunContext) {
      const url = args.url.trim();
      if (url.length === 0) throw new Error("url must be a non-empty string");
      const file = await options.downloader.fetchFile(
        { url },
        exec.signal === undefined ? {} : { signal: exec.signal },
      );
      const attachment = await options.attachments.saveFile({
        data: file.bytes,
        name: file.name,
      });
      exec.signal.throwIfAborted();
      const ownerSession = exec.agent?.session.id;
      const hostPath =
        ownerSession === undefined || options.documentInputPath === undefined
          ? undefined
          : options.attachments.fileHostPath(attachment);
      const readPath =
        hostPath === undefined
          ? undefined
          : options.documentInputPath?.(String(ownerSession), hostPath);
      return {
        url: file.url,
        mediaType: file.mediaType,
        bytes: file.bytes.byteLength,
        name: file.name,
        attachment: attachment as unknown as Record<string, never>,
        ...(readPath === undefined
          ? {}
          : { readPath, ownerSession: String(ownerSession) }),
      };
    },
  });
}
