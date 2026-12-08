import type {
  AssistantMessageNode,
  ConversationNode,
  ConversationSnapshot,
  ModelRetryNode,
  RunningToolCall,
} from "@deepseek-ai/dsh-client-ui-conversation/client";
import type { LegacyConversationSlice } from "@deepseek-ai/dsh-client-ui-chat/client";
import type {
  QaArtifactView,
  QaFileView,
  QaImageMediaType,
  QaImageView,
  QaMessage,
  QaWorkItem,
} from "../types.js";
import { artifactsOfToolResult } from "./chat-artifacts.js";
import {
  deliveredDocuments,
  requestedDocumentAttachment,
  selectDocument,
  type QaDocumentDelivery,
} from "../shared/document-redelivery.js";
import { answerReviewsOf } from "./answer-review.js";
import { chatLegacyOf } from "./turn-sources.js";
import { toWorkspaceRelativeText } from "./workspace-paths.js";
import { parseSettlement, settlementView } from "./settlement.js";
import { retryWorkCopy, turnErrorCopy } from "./failure-copy.js";
import {
  QA_MODEL_BUDGET_STOP,
  QA_MODEL_TIMEOUT_STOP,
  QA_TOOL_LOOP_STOP,
} from "../shared/tool-loop-stop.js";
import {
  flattenToolOutput,
  toolStatus,
  workTool,
} from "./tool-presentation.js";

/**
 * The hidden regeneration prompt. Regenerate sends this as an ordinary
 * prompt — the session has no truncation seam, so a "variant" is a real
 * follow-up turn — and the projection drops it from the visible transcript,
 * leaving the consecutive answer turns to read as variants of one question.
 */
export const QA_REGENERATE_MARKER =
  "Перегенерируй свой предыдущий ответ — дай новый вариант, не повторяя предыдущий.";

/**
 * Terminal row of a turn a person stopped. "Готово" claims a complete answer,
 * and a stopped turn commits a prefix instead, so the row says both what
 * happened and what the reader is holding.
 */
const QA_TURN_STOPPED_COPY =
  "Ход остановлен: ответ неполный. Отправь запрос ещё раз, чтобы получить ответ целиком.";

interface OrderedWorkItem {
  readonly order: number;
  readonly item: QaWorkItem;
}

interface QaMessageStats {
  readonly durationMs: number;
  readonly ttftMs: number | null;
  readonly tokensPerSecond: number | null;
}

interface TextMessage {
  readonly id: string;
  readonly order: number;
  readonly text: string;
  readonly status: "streaming" | "committed";
  readonly timestamp?: number;
  /** Durable log position; feedback is keyed to it. */
  readonly seq?: number;
  readonly turn?: number;
  readonly stats?: QaMessageStats;
}

interface TurnBuffer {
  readonly turn: number;
  readonly text: TextMessage[];
  readonly work: OrderedWorkItem[];
  /** Files this turn's tools produced, in the order they were reported. */
  readonly artifacts: QaArtifactView[];
  redelivery?: QaDocumentDelivery;
  /**
   * Position of the prefix the Host froze when a person stopped this turn, or
   * undefined when nothing stopped it. A stopped turn is a separate outcome:
   * its answer is a prefix, so it must not read as a finished one.
   */
  stoppedAt?: number;
  stoppedCopy?: string;
}

interface ToolHead {
  readonly turn: number;
  readonly order: number;
  readonly name: string;
  readonly argsRaw: string;
  readonly time: number;
}

interface OrderedMessage {
  readonly order: number;
  readonly message: QaMessage;
}

/**
 * Durable image references carried by user content. The core ContentBlock
 * vocabulary is not installed client-side, so the shape is matched
 * structurally against the host contract ({type:"image", attachment:{...}}).
 */
function visibleContentImages(
  content: readonly unknown[],
): readonly QaImageView[] {
  const images: QaImageView[] = [];
  for (const block of content) {
    if (typeof block !== "object" || block === null) continue;
    const record = block as Record<string, unknown>;
    if (record.type !== "image") continue;
    const attachment = record.attachment as Record<string, unknown> | undefined;
    const attachmentId = attachment?.attachmentId;
    const mediaType = attachment?.mediaType;
    if (typeof attachmentId !== "string" || attachmentId === "") continue;
    const reference = attachment as Partial<
      NonNullable<QaImageView["reference"]>
    >;
    images.push({
      ...(typeof reference.bytes === "number" &&
      typeof reference.width === "number" &&
      typeof reference.height === "number" &&
      ["image/png", "image/jpeg", "image/webp", "image/gif"].includes(
        String(mediaType),
      )
        ? { reference: reference as NonNullable<QaImageView["reference"]> }
        : {}),
      attachmentId,
      mediaType: (typeof mediaType === "string"
        ? mediaType
        : "image/png") as QaImageMediaType,
    });
  }
  return images;
}

/**
 * Durable file references carried by user content. Files reach the model as
 * handle text (name, size, stored path), so the row shows the same handle;
 * matched structurally for the same reason as the images above.
 */
function visibleContentFiles(
  content: readonly unknown[],
): readonly QaFileView[] {
  const files: QaFileView[] = [];
  for (const block of content) {
    if (typeof block !== "object" || block === null) continue;
    const record = block as Record<string, unknown>;
    if (record.type !== "file") continue;
    const attachment = record.attachment as Record<string, unknown> | undefined;
    const attachmentId = attachment?.attachmentId;
    if (typeof attachmentId !== "string" || attachmentId === "") continue;
    files.push({
      attachmentId,
      name:
        typeof attachment?.name === "string" && attachment.name !== ""
          ? attachment.name
          : "файл",
      bytes: typeof attachment?.bytes === "number" ? attachment.bytes : 0,
    });
  }
  return files;
}

function visibleContentText(content: readonly unknown[]): string {
  return content
    .flatMap((block) => {
      if (typeof block !== "object" || block === null) return [];
      return Reflect.get(block, "type") === "text" &&
        typeof Reflect.get(block, "text") === "string"
        ? [Reflect.get(block, "text") as string]
        : [];
    })
    .join("");
}

function visibleAssistantText(
  blocks: readonly { readonly kind: string; readonly text?: string }[],
  workspaceRoot: string | undefined,
): string {
  return toWorkspaceRelativeText(
    blocks
      .filter(
        (block): block is { readonly kind: "text"; readonly text: string } =>
          block.kind === "text" && typeof block.text === "string",
      )
      .map((block) => block.text)
      .join(""),
    workspaceRoot,
  );
}

/**
 * Response timing for the message row, straight from the host-recorded step
 * boundaries. Tokens per second is an estimate — the client never sees a
 * token-count contract, so visible text is measured at the usual ≈4
 * characters per token over the generation window (first token → completed).
 */
function messageStats(
  text: string,
  timing: AssistantMessageNode["timing"],
): QaMessageStats | undefined {
  if (timing === undefined) return undefined;
  const start = timing.stepStartTime;
  const first = timing.firstTokenTime;
  const end = timing.completedTime;
  if (start === null && first === null) return undefined;
  const durationMs =
    start === null
      ? Math.max(0, end - (first ?? end))
      : Math.max(0, end - start);
  const ttftMs =
    start === null || first === null ? null : Math.max(0, first - start);
  let tokensPerSecond: number | null = null;
  if (first !== null && end > first && text.length > 0) {
    tokensPerSecond = Math.round(text.length / 4 / ((end - first) / 1_000));
  }
  return { durationMs, ttftMs, tokensPerSecond };
}

function getTurn(turns: Map<number, TurnBuffer>, turn: number): TurnBuffer {
  let buffer = turns.get(turn);
  if (buffer === undefined) {
    buffer = { turn, text: [], work: [], artifacts: [] };
    turns.set(turn, buffer);
  }
  return buffer;
}

function collectAssistant(
  node: AssistantMessageNode,
  turns: Map<number, TurnBuffer>,
  toolHeads: Map<string, ToolHead>,
  showReasoning: boolean,
  workspaceRoot: string | undefined,
): void {
  const turn = getTurn(turns, node.turn);
  // The Host sets the flag on a message it committed after a stop, and on the
  // frozen prefix it assembles from the chunks when nothing was committed.
  if (node.interrupted === true) turn.stoppedAt = node.seq;
  const text = visibleAssistantText(node.blocks, workspaceRoot);
  if (text !== "") {
    turn.text.push({
      id: `assistant:${node.messageId ?? node.seq}`,
      seq: node.seq,
      order: node.seq,
      text,
      status: "committed",
      timestamp: node.time,
      turn: node.turn,
      stats: messageStats(text, node.timing),
    });
  }
  node.blocks.forEach((block, index) => {
    const order = node.seq + index / 1_000;
    if (block.kind === "reasoning" && showReasoning && block.text.trim()) {
      turn.work.push({
        order,
        item: {
          id: `reasoning:${node.messageId ?? node.seq}:${index}`,
          kind: "reasoning",
          text: block.text,
          status: "complete",
        },
      });
    } else if (block.kind === "tool-call" && block.callId !== "") {
      toolHeads.set(block.callId, {
        turn: node.turn,
        order,
        name: block.name,
        argsRaw: block.argsRaw,
        time: node.time,
      });
    }
  });
}

function collectSettledTools(
  nodes: readonly ConversationNode[],
  turns: Map<number, TurnBuffer>,
  toolHeads: Map<string, ToolHead>,
): Set<string> {
  const settled = new Set<string>();
  let nearestTurn: number | undefined;
  for (const node of nodes) {
    if (node.kind === "assistant") nearestTurn = node.turn;
    // Errored results render as failed rows (toolStatus maps them) so the
    // work view does not silently drop activity; source collection keeps
    // skipping them — a failed tool produced no evidence.
    if (node.kind !== "tool-result") continue;
    const head = toolHeads.get(node.callId);
    const turnNumber = head?.turn ?? nearestTurn;
    if (turnNumber === undefined) continue;
    const name = head?.name ?? node.call?.name ?? node.callId;
    const argsRaw = head?.argsRaw ?? node.call?.argsRaw ?? "";
    getTurn(turns, turnNumber).work.push({
      order: head?.order ?? node.seq,
      item: workTool(
        node.callId,
        name,
        argsRaw,
        toolStatus(node),
        node.callTime ?? head?.time,
        node.time,
        flattenToolOutput(node),
      ),
    });
    settled.add(node.callId);
  }
  return settled;
}

/**
 * The files each turn's tools handed over, keyed onto the turn that made them.
 *
 * This reads the settled tool results whatever the work-view switch says: a
 * produced document is part of the answer, not tool noise, so a stand that
 * hides the tool rows must still hand the file to the reader. The turn is
 * resolved exactly as the work rows resolve it, because the card belongs to the
 * answer the same turn wrote.
 */
function collectTurnArtifacts(
  nodes: readonly ConversationNode[],
  turns: Map<number, TurnBuffer>,
  toolHeads: Map<string, ToolHead>,
  workspaceRoot: string | undefined,
): void {
  let nearestTurn: number | undefined;
  const editGroups = new Map<string, number>();
  const outputGroups = new Map<string, number>();
  const produced = new Map<string, QaDocumentDelivery>();
  let pending: QaDocumentDelivery | undefined;
  for (const node of nodes) {
    if (node.kind === "user" || node.kind === "steering") {
      pending = undefined;
      // Steering replaces the active turn's delivery instruction. A new
      // request below can select it again; an edit must release the old file.
      if (node.kind === "steering" && nearestTurn !== undefined)
        delete getTurn(turns, nearestTurn).redelivery;
      const requested = requestedDocumentAttachment(
        visibleContentText(node.content),
      );
      if (
        requested !== undefined &&
        node.content.every((part) => part.type === "text")
      ) {
        const source = node.source as {
          qaDocumentDelivery?: QaDocumentDelivery | null;
        };
        pending = (source as { qaDeliveryReply?: boolean }).qaDeliveryReply
          ? undefined
          : "qaDocumentDelivery" in source
            ? (source.qaDocumentDelivery ?? undefined)
            : selectDocument(produced.values(), requested);
      }
    }
    if (node.kind === "assistant") {
      nearestTurn = node.turn;
      if (pending) getTurn(turns, node.turn).redelivery = pending;
      pending = undefined;
    }
    if (node.kind !== "tool-result" || node.isError) continue;
    const head = toolHeads.get(node.callId);
    const name = head?.name ?? node.call?.name;
    const turnNumber = head?.turn ?? nearestTurn;
    if (name === undefined || turnNumber === undefined) continue;
    const buffer = getTurn(turns, turnNumber);
    const output = flattenToolOutput(node);
    if (output)
      for (const file of deliveredDocuments(name, output))
        produced.set(file.path, file);
    for (const artifact of artifactsOfToolResult(
      name,
      output,
      node.meta,
      workspaceRoot,
    )) {
      if (name === "spreadsheet_edit") {
        // The input path stays inside the projection. A basename alone would
        // collapse separate uploads or intentionally named alternative outputs.
        const args = node.args;
        const file = args.text("file");
        if (file) {
          const key = JSON.stringify([turnNumber, file, artifact.name]);
          const chain = outputGroups.get(JSON.stringify([turnNumber, file]));
          const index =
            editGroups.get(key) ??
            (chain !== undefined &&
            (!args.text("filename") ||
              buffer.artifacts[chain]?.name === artifact.name)
              ? chain
              : undefined);
          const slot = index ?? buffer.artifacts.length;
          const previous = buffer.artifacts[slot];
          if (!previous) buffer.artifacts.push(artifact);
          else if (previous.path !== artifact.path) {
            const { earlierEdits = [], ...last } = previous;
            buffer.artifacts[slot] = {
              ...artifact,
              earlierEdits: [
                last,
                ...earlierEdits.filter((item) => item.path !== artifact.path),
              ],
            };
          }
          editGroups.set(key, slot);
          outputGroups.set(JSON.stringify([turnNumber, artifact.path]), slot);
          continue;
        }
      }
      // One file reported twice in a turn — a conversion that rewrote its own
      // bundle — is one card, not two.
      const existing = buffer.artifacts.findIndex(
        (seen) => seen.path === artifact.path,
      );
      if (existing >= 0) buffer.artifacts[existing] = artifact;
      else buffer.artifacts.push(artifact);
    }
  }
}

function collectRunningTool(
  call: RunningToolCall,
  turns: Map<number, TurnBuffer>,
  toolHeads: Map<string, ToolHead>,
): void {
  const head = toolHeads.get(call.callId);
  getTurn(turns, call.turn).work.push({
    order: head?.order ?? Number.MAX_SAFE_INTEGER - call.time,
    item: workTool(
      call.callId,
      call.name,
      // A preparing call has no complete arguments yet.
      call.phase === "start" ? call.argsRaw : "",
      "running",
      call.time,
      undefined,
      null,
    ),
  });
}

/**
 * One host-scheduled model-request retry as a work-group row. The copy is
 * code-driven only: the carried provider message can contain host internals.
 */
function collectModelRetry(
  node: ModelRetryNode,
  turns: Map<number, TurnBuffer>,
): void {
  getTurn(turns, node.turn).work.push({
    order: node.seq,
    item: {
      id: `retry:${node.retryId}:${node.retry}`,
      kind: "progress",
      text: retryWorkCopy({
        mode: node.mode,
        retry: node.retry,
        ...(node.mode === "normal" ? { maxRetries: node.maxRetries } : {}),
        delayMs: node.delayMs,
        retryState: node.retryState,
        failureCode: node.failure.code,
      }),
      // Only a scheduled wait is live; "started" attempts are settled history
      // because their outcome arrives as further steps, retries, or the turn
      // end — the node itself never advances past "started".
      status: node.retryState === "scheduled" ? "running" : "complete",
    },
  });
}

function emitTurn(
  legacy: LegacyConversationSlice,
  running: boolean,
  turn: TurnBuffer,
  output: OrderedMessage[],
  erroredCode: string | undefined,
): void {
  const timing = legacy.turnTimings.get(turn.turn);
  const completed =
    timing?.endTime !== undefined || legacy.turnEnds.has(turn.turn);
  // A provider failure already names its own outcome on the row it adds, so it
  // wins over the stop marker; a stopped turn is the other terminal outcome the
  // surface must not print as a finished answer.
  const stoppedAt = erroredCode === undefined ? turn.stoppedAt : undefined;
  const sortedText = [...turn.text].sort(
    (left, right) => left.order - right.order,
  );
  const partial = sortedText.find((message) => message.status === "streaming");
  const committed = sortedText.filter(
    (message) => message.status === "committed",
  );
  const hasVisibleActiveWork =
    running &&
    !completed &&
    turn.work.some(({ item }) => item.status === "running");
  const finalText =
    partial ?? (hasVisibleActiveWork ? undefined : committed.at(-1));
  const progress =
    finalText === undefined
      ? committed
      : committed.filter((message) => message !== finalText);
  for (const message of progress) {
    turn.work.push({
      order: message.order,
      item: {
        id: `progress:${message.id}`,
        kind: "progress",
        text: message.text,
        status: "complete",
      },
    });
  }

  if (turn.work.length > 0) {
    const items = [...turn.work]
      .sort((left, right) => left.order - right.order)
      .map(({ item }) => item);
    const workOrder = Math.min(
      ...turn.work.map(({ order }) => order),
      (finalText?.order ?? Number.MAX_SAFE_INTEGER) - 0.001,
    );
    output.push({
      order: workOrder,
      message: {
        id: `work:${turn.turn}`,
        role: "work",
        turn: turn.turn,
        status:
          erroredCode !== undefined
            ? "error"
            : stoppedAt !== undefined
              ? "stopped"
              : completed || !running
                ? "complete"
                : "running",
        ...(timing?.startTime === undefined
          ? {}
          : { startedAt: timing.startTime }),
        ...(timing?.endTime === undefined ? {} : { endedAt: timing.endTime }),
        items,
      },
    });
  } else {
    for (const message of progress) {
      output.push({
        order: message.order,
        message: {
          id: message.id,
          role: "assistant",
          text: message.text,
          status: message.status,
          turn: turn.turn,
          ...(message.seq === undefined ? {} : { seq: message.seq }),
          ...(message.timestamp === undefined
            ? {}
            : { timestamp: message.timestamp }),
          ...(message.stats === undefined ? {} : { stats: message.stats }),
        },
      });
    }
  }

  if (finalText !== undefined) {
    const files =
      turn.redelivery &&
      finalText.status === "committed" &&
      stoppedAt === undefined &&
      erroredCode === undefined
        ? [
            turn.redelivery,
            ...turn.artifacts.filter(
              (file) => file.path !== turn.redelivery!.path,
            ),
          ]
        : turn.artifacts;
    output.push({
      order: finalText.order,
      message: {
        id: finalText.id,
        role: "assistant",
        text: finalText.text,
        status: finalText.status,
        forkable:
          completed &&
          erroredCode === undefined &&
          stoppedAt === undefined &&
          finalText.status === "committed" &&
          finalText.seq !== undefined,
        turn: turn.turn,
        // The durable log position is what a rating is filed under: an answer
        // that reaches the browser without it cannot be rated at all.
        ...(finalText.seq === undefined ? {} : { seq: finalText.seq }),
        ...(finalText.timestamp === undefined
          ? {}
          : { timestamp: finalText.timestamp }),
        ...(finalText.stats === undefined ? {} : { stats: finalText.stats }),
        // The files this turn produced are handed over under the answer that
        // produced them, whatever the work-view switch hides above.
        ...(files.length === 0 ? {} : { artifacts: files }),
      },
    });
  }

  if (stoppedAt !== undefined) {
    // Shown even when the frozen prefix carried no text at all, because that is
    // the case where the turn would otherwise close silently. The order keeps
    // the row inside this turn's log slot, so a newer turn still follows it.
    output.push({
      order: stoppedAt + 0.5,
      message: {
        id: `turn-stopped:${turn.turn}`,
        role: "system",
        text: turn.stoppedCopy ?? QA_TURN_STOPPED_COPY,
        status: "info",
      },
    });
  }
}

/** Project end-user messages plus optional operator-approved work detail. */
export function projectTranscript(
  snapshot: ConversationSnapshot | undefined,
  options: {
    /** Live sharing state can change after the signed transcript arrives. */
    readonly showOwnerByline?: boolean;
    /** Live turn lifecycle from the bound Session (drives running-row status). */
    readonly running?: boolean;
    readonly showToolActivity?: boolean;
    readonly showReasoning?: boolean;
    /**
     * The chat's subagent display names keyed by session id, read from the
     * host list snapshot; settlement notices prefer them over the raw ids.
     */
    readonly subagentNames?: Readonly<Record<string, string>>;
    /** Sign settlement titles with deterministic codenames. */
    readonly subagentCodenames?: boolean;
    /**
     * The chat's own workspace directory. An answer that quotes a file inside it
     * is made to name the file instead of locating it, because the directory is
     * the account's own and the transcript is not where that layout belongs.
     */
    readonly workspaceRoot?: string;
  } = {},
): readonly QaMessage[] {
  const legacy = chatLegacyOf(snapshot);
  const running = options.running === true;
  const workspaceRoot = options.workspaceRoot;
  const output: OrderedMessage[] = [];
  const turns = new Map<number, TurnBuffer>();
  const toolHeads = new Map<string, ToolHead>();
  const erroredTurns = new Map<number, string | undefined>();

  for (const node of legacy.nodes) {
    if (node.kind === "user" || node.kind === "steering") {
      const text = visibleContentText(node.content);
      const images = visibleContentImages(node.content);
      const files = visibleContentFiles(node.content);
      if (text === QA_REGENERATE_MARKER) continue;
      const source = node.source as {
        qaAuthor?: string;
        qaOwnerByline?: boolean | null;
        qaDeliveryReply?: boolean;
        qaDocumentDelivery?: QaDocumentDelivery | null;
      };
      if (
        text === "" &&
        images.length === 0 &&
        files.length === 0 &&
        !source.qaDeliveryReply
      )
        continue;
      // Only an owner's message carries a byline preference. Before admission
      // completes, the signed record already describes how to render it.
      const showAuthor =
        typeof source.qaOwnerByline !== "boolean" ||
        (options.showOwnerByline ?? source.qaOwnerByline);
      if (text !== "" || images.length > 0 || files.length > 0)
        output.push({
          order: node.seq,
          message: {
            id: `${node.kind}:${node.seq}`,
            role: "user",
            text,
            ...(showAuthor && source.qaAuthor !== undefined
              ? { author: source.qaAuthor }
              : {}),
            status: "committed",
            timestamp: node.time,
            ...(images.length === 0 ? {} : { images }),
            ...(files.length === 0 ? {} : { files }),
          },
        });
      if (source.qaDeliveryReply) {
        const file = source.qaDocumentDelivery;
        output.push({
          order: node.seq + 0.5,
          message: {
            id: `document-delivery:${node.seq}`,
            role: "assistant",
            text: file
              ? "Прикрепляю тот же документ."
              : "Уточните название ранее созданного файла DOCX.",
            status: "committed",
            timestamp: node.time,
            ...(file ? { artifacts: [file] } : {}),
          },
        });
      }
    } else if (node.kind === "assistant") {
      collectAssistant(
        node,
        turns,
        toolHeads,
        options.showReasoning === true,
        workspaceRoot,
      );
    } else if (node.kind === "context") {
      // Subagent settlement notices (the host injects them when a background
      // child finishes) read as status rows; other context injections stay
      // hidden — they are operator plumbing, not QA-facing content.
      const label = node.producer.label ?? "";
      if (!label.toLowerCase().startsWith("subagent")) continue;
      const text = visibleContentText(node.content);
      if (text.trim() === "") continue;
      const settled = parseSettlement(text);
      const view =
        settled === undefined
          ? undefined
          : settlementView(settled, {
              nameOf: (id) => options.subagentNames?.[id],
              codenames: options.subagentCodenames === true,
            });
      output.push({
        order: node.seq,
        message: {
          id: `context:${node.seq}`,
          role: "system",
          text:
            view === undefined
              ? text.replace(/\s+/gu, " ").trim().slice(0, 280)
              : view.title,
          status: "info",
          timestamp: node.time,
          ...(view === undefined ? {} : { notice: view }),
        },
      });
    } else if (node.kind === "command") {
      // Human commands are durable events, not messages: the Host writes
      // `command/run` and `command/done` into the session log and the model
      // never sees either. Projecting them here is what makes the row land in
      // the right place in the transcript and survive a reload.
      const name = node.name;
      // `no-review` is both how Fast carries a turn and how a reader waives one
      // review by hand, and the answer row already says which of the two
      // happened. The command event is logged before the message it queues, so
      // projecting it draws a control card above the question it belongs to.
      // A refusal stays, because that is the one outcome with no other voice.
      const silentWaiver =
        name === "no-review" && node.outcome?.kind !== "error";
      if (name !== null && !silentWaiver) {
        const args = (node.args ?? "").replace(/^[\t\n\r ]+/u, "");
        output.push({
          order: node.seq,
          message: {
            id: `command:${node.seq}`,
            role: "system",
            text: `/${name}`,
            status: node.outcome?.kind === "error" ? "error" : "info",
            timestamp: node.time,
            command: {
              commandId: String(node.commandId),
              name,
              ...(args === "" ? {} : { args }),
              state:
                node.outcome === null
                  ? "running"
                  : node.outcome.kind === "success"
                    ? "success"
                    : "error",
              ...(node.outcome?.text === undefined
                ? {}
                : { resultText: node.outcome.text }),
              ...(node.outcome?.sourceEventSeq === undefined
                ? {}
                : { sourceEventSeq: node.outcome.sourceEventSeq }),
            },
          },
        });
      }
    } else if (node.kind === "turn-error") {
      erroredTurns.set(node.turn, node.code);
      output.push({
        order: node.seq,
        message: {
          id: `turn-error:${node.seq}`,
          role: "system",
          text: turnErrorCopy(node.code),
          status: "error",
          timestamp: node.time,
        },
      });
    } else if (node.kind === "model-retry") {
      collectModelRetry(node, turns);
    } else if (node.kind === "turn-max-tokens") {
      output.push({
        order: node.seq,
        message: {
          id: `turn-max-tokens:${node.seq}`,
          role: "system",
          text: "Ответ достиг предельной длины.",
          status: "info",
          timestamp: node.time,
        },
      });
    }
  }

  collectTurnArtifacts(legacy.nodes, turns, toolHeads, workspaceRoot);

  for (const turn of snapshot?.views.get("chat")?.timeline?.turns.values() ??
    []) {
    const end = turn.end;
    const reason = end?.data.reason;
    if (reason?.kind !== "aborted" || reason.reason.kind !== "hook" || !end)
      continue;
    const copy = guardStopCopy(reason.reason.reason);
    if (copy === undefined) continue;
    const buffer = getTurn(turns, turn.turn);
    buffer.stoppedAt = end.seq;
    buffer.stoppedCopy = copy;
  }

  if (options.showToolActivity === true) {
    const settled = collectSettledTools(legacy.nodes, turns, toolHeads);
    for (const call of legacy.runningCalls) {
      if (!settled.has(call.callId)) {
        collectRunningTool(call, turns, toolHeads);
      }
    }
  }

  if (legacy.partial !== null) {
    const partialTurn = getTurn(turns, legacy.partial.turn);
    const text = visibleAssistantText(legacy.partial.blocks, workspaceRoot);
    if (text !== "") {
      partialTurn.text.push({
        id: `assistant:partial:${legacy.partial.turn}:${legacy.partial.step}`,
        order: Number.MAX_SAFE_INTEGER - 1,
        text,
        status: "streaming",
      });
    }
    legacy.partial.blocks.forEach((block, index) => {
      if (
        block.kind === "reasoning" &&
        options.showReasoning === true &&
        block.text.trim()
      ) {
        partialTurn.work.push({
          order: Number.MAX_SAFE_INTEGER - 10 + index / 1_000,
          item: {
            id: `reasoning:partial:${legacy.partial?.turn}:${legacy.partial?.step}:${index}`,
            kind: "reasoning",
            text: block.text,
            status: "running",
          },
        });
      } else if (
        block.kind === "tool-call" &&
        options.showToolActivity === true &&
        block.callId !== "" &&
        !legacy.runningCalls.some((call) => call.callId === block.callId)
      ) {
        partialTurn.work.push({
          order: Number.MAX_SAFE_INTEGER - 9 + index / 1_000,
          item: workTool(
            block.callId,
            block.name,
            block.argsRaw,
            "running",
            undefined,
            undefined,
            null,
          ),
        });
      }
    });
  }

  for (const turn of turns.values()) {
    emitTurn(legacy, running, turn, output, erroredTurns.get(turn.turn));
  }
  const reviews = answerReviewsOf(snapshot);
  return output
    .sort((left, right) => left.order - right.order)
    .map(({ message }) => {
      const review =
        message.role === "assistant" && message.seq !== undefined
          ? reviews.get(message.seq)
          : undefined;
      return review === undefined ? message : { ...message, review };
    });
}

function guardStopCopy(reason: string): string | undefined {
  switch (reason) {
    case QA_TOOL_LOOP_STOP:
      return "Ход остановлен из-за повторных вызовов инструмента. Ответ может быть неполным.";
    case QA_MODEL_BUDGET_STOP:
      return "Ход остановлен по лимиту работы модели. Ответ может быть неполным.";
    case QA_MODEL_TIMEOUT_STOP:
      return "Ход остановлен по тайм-ауту генерации. Ответ может быть неполным.";
    default:
      return undefined;
  }
}
