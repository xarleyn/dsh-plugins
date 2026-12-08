import type { Agent } from "@deepseek-ai/dsh-agent";
import type { Context } from "@deepseek-ai/cordis";
import {
  SessionId,
  type Session,
  type SessionEvent,
} from "@deepseek-ai/dsh-session";
import { defineTool } from "@deepseek-ai/dsh-tools";
import { QaSourceCollector } from "./collector.js";
import { createDefaultSourceExtractorRegistry } from "./extractors.js";
import { normalizeReportedSource } from "./reported.js";
import {
  MemoryQaProvenanceSnapshotStore,
  type QaProvenanceSnapshotStore,
} from "./snapshot-store.js";
import type {
  QaReportedSource,
  QaSourceOrigin,
  QaSourceReference,
  QaTurnSources,
} from "./types.js";
import type { ResolvedQaSurfaceConfig } from "../types.js";

const QA_SOURCES_EVENT = "qa/sources" as const;
export const QA_REPORT_SOURCES_TOOL = "qa_report_sources";

declare module "@deepseek-ai/dsh-session" {
  interface SessionEventMap {
    "qa/sources": QaTurnSources;
  }
}

interface SubagentInfo {
  readonly runId: string;
  readonly provider: string;
  readonly id: string;
  readonly local: boolean;
}

declare module "@deepseek-ai/cordis" {
  interface Events {
    "subagent/start"(info: SubagentInfo): void;
    "subagent/end"(info: SubagentInfo): void;
  }
}

interface ToolCallRecord {
  readonly turn: number;
  readonly step: number;
  readonly callId: string;
  readonly name: string;
  readonly args: unknown;
}

interface LineageRecord extends SubagentInfo {
  readonly parentSessionId: string;
  readonly rootSessionId: string;
  readonly rootTurn: number;
  reported: boolean;
}

function eventCallId(event: SessionEvent<"tool/result">): string | undefined {
  const message = event.data.message as unknown as Record<string, unknown>;
  const source = stringRecord(message.source);
  const block = stringRecord(event.data.message.content[0]);
  const ids = [
    source?.callId,
    message.toolCallId,
    block?.toolCallId,
    block?.callId,
  ].filter((id): id is string => typeof id === "string" && id !== "");
  // Current messages pair at the message level. Old nested records remain
  // readable, but contradictory identities never authorise an unrelated file.
  return ids.length > 0 && ids.every((id) => id === ids[0])
    ? ids[0]
    : undefined;
}

function eventResult(event: SessionEvent<"tool/result">): unknown {
  const block = stringRecord(event.data.message.content[0]);
  return block?.content ?? event.data.message.content;
}

function currentTurn(session: Session): number {
  let turn = 0;
  for (const event of session.snapshotEvents()) {
    if (event.type === "turn/start") turn = event.data.turn;
  }
  return turn;
}

function inheritedSource(
  source: QaSourceReference,
  lineage: LineageRecord,
): QaSourceReference {
  return {
    ...source,
    evidence: "inherited",
    origins: source.origins.map((origin) => ({
      ...origin,
      role: "subagent",
      subagentRunId: lineage.runId,
      subagentSessionId: lineage.id,
    })),
  };
}

function stringRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** Host authority for collection, replay, delegation inheritance and snapshots. */
export class QaProvenanceHost {
  private readonly collectors = new Map<
    string,
    Map<number, QaSourceCollector>
  >();
  private readonly snapshots = new Map<string, Map<number, QaTurnSources>>();
  private readonly seededSessions = new Set<string>();
  private readonly calls = new Map<string, Map<string, ToolCallRecord>>();
  private readonly lineage = new Map<string, LineageRecord>();
  private readonly disposers: (() => void)[] = [];

  constructor(
    private readonly ctx: Context,
    private readonly config: () => ResolvedQaSurfaceConfig,
    private readonly store: QaProvenanceSnapshotStore = new MemoryQaProvenanceSnapshotStore(),
    private readonly onPersistenceError: (error: unknown) => void = () =>
      undefined,
  ) {
    for (const session of ctx.sessions.list()) this.seed(session);
    this.disposers.push(
      ctx.on("session/created", (session) => this.seed(session), {
        global: true,
      }),
      ctx.on(
        "session/event",
        (session, event) => this.observeEvent(session, event),
        { global: true },
      ),
      ctx.on("session/disposed", (session) => this.forget(session), {
        global: true,
      }),
      ctx.on(
        "agent/turn-stopping",
        ({ agent, turn }) => this.materialize(agent, turn),
        { global: true },
      ),
      ctx.on("subagent/start", (info) => this.startSubagent(info), {
        global: true,
      }),
      ctx.on("subagent/end", (info) => this.endSubagent(info), {
        global: true,
      }),
    );
    this.registerReportTool();
  }

  dispose(): void {
    for (const dispose of this.disposers.splice(0).reverse()) dispose();
    this.forgetAll();
  }

  /**
   * Drop the in-memory per-session records of one chat. Long-lived servers
   * outlive their sessions by weeks; without this the collector, snapshot,
   * call and lineage maps grow with every chat and turn forever. The durable
   * snapshot file is intentionally kept: `session/disposed` also fires for
   * runtime teardown of a chat that still exists and will be reopened, and
   * its stored turns are what let the transcript show sources after a Host
   * restart. Growth of the file is bounded by the snapshot store's caps.
   */
  private forget(session: Session): void {
    this.forgetById(String(session.id));
  }

  private forgetById(sessionId: string): void {
    this.collectors.delete(sessionId);
    this.snapshots.delete(sessionId);
    this.seededSessions.delete(sessionId);
    this.calls.delete(sessionId);
    this.lineage.delete(sessionId);
  }

  /**
   * Drop everything kept about one chat, in memory and in storage alike.
   *
   * Unlike {@link forget}, which runs on every teardown of a chat that still
   * exists and deliberately keeps its stored turns, this is for a chat that is
   * gone: nothing will reopen it, so the durable shard goes with it. The
   * administrative deletion calls this in the same act that removes the
   * session's logs.
   *
   * @param sessionId - the chat whose collected sources are dropped.
   */
  dropSession(sessionId: string): void {
    this.forgetById(sessionId);
    this.store.drop(sessionId);
  }

  private forgetAll(): void {
    this.collectors.clear();
    this.snapshots.clear();
    this.seededSessions.clear();
    this.calls.clear();
    this.lineage.clear();
  }

  bundles(sessionId: string): readonly QaTurnSources[] {
    const session = this.ctx.sessions.get(SessionId(sessionId));
    if (session !== undefined) this.seed(session);
    else this.hydrateStored(sessionId);
    const turns = new Set<number>([
      ...(this.collectors.get(sessionId)?.keys() ?? []),
      ...(this.snapshots.get(sessionId)?.keys() ?? []),
    ]);
    return [...turns]
      .sort((left, right) => left - right)
      .map(
        (turn) =>
          this.collectors.get(sessionId)?.get(turn)?.snapshot() ??
          this.snapshots.get(sessionId)?.get(turn),
      )
      .filter((bundle): bundle is QaTurnSources => bundle !== undefined);
  }

  sourceAllowed(
    sessionId: string,
    path: string,
    {
      includeDiscovered = false,
    }: { readonly includeDiscovered?: boolean } = {},
  ): boolean {
    return this.bundles(sessionId).some(
      (bundle) =>
        bundle.sources.some((source) => source.path === path) ||
        (includeDiscovered &&
          bundle.discovered?.some(
            (source) =>
              source.path === path && source.metadata?.searchMatch === true,
          ) === true),
    );
  }

  /** Copy only evidence of turns present in the child's durable prefix. */
  forkSnapshots(parentId: string, childId: string, throughTurn: number): void {
    for (const bundle of this.bundles(parentId)) {
      if (bundle.turn > throughTurn) continue;
      const copy = { ...bundle, sessionId: childId };
      if (!this.persistSnapshot(copy))
        throw new Error("Fork source evidence could not be saved.");
      this.sessionSnapshots(childId).set(copy.turn, copy);
      this.collectors.get(childId)?.delete(copy.turn);
    }
  }

  private seed(session: Session): void {
    const sessionId = String(session.id);
    if (this.seededSessions.has(sessionId)) return;
    this.hydrateStored(sessionId);
    for (const event of session.snapshotEvents()) {
      const turn = stringRecord(event.data)?.turn;
      // A branch snapshot also includes reported/delegated evidence which
      // replaying only its own copied tool results cannot reconstruct.
      if (
        session.header.isSeeded === true &&
        session.header.origin !== "subagent" &&
        event.seq < session.inheritedEventCount &&
        typeof turn === "number" &&
        (this.snapshots.get(sessionId)?.get(turn)?.sources.length ?? 0) > 0
      )
        continue;
      this.observeEvent(session, event);
    }
    this.seededSessions.add(sessionId);
    // Recovered evidence must survive the next idle teardown without requiring
    // another model turn. Merge via the collector to retain reported/delegated data.
    const ended = new Set(
      session
        .snapshotEvents()
        .flatMap((event) =>
          event.type === "turn/end" ? [event.data.turn] : [],
        ),
    );
    for (const [turn, collector] of this.collectors.get(sessionId) ?? []) {
      if (!ended.has(turn)) continue;
      const bundle = collector.snapshot();
      if (this.persistSnapshot(bundle))
        this.sessionSnapshots(sessionId).set(turn, bundle);
    }
  }

  private observeEvent(session: Session, event: SessionEvent): void {
    const sessionId = String(session.id);
    if (event.type === QA_SOURCES_EVENT) {
      this.sessionSnapshots(sessionId).set(event.data.turn, event.data);
      // Backward compatibility: once an old journal has been repaired as
      // ignorable and can be opened, migrate its snapshot out of Harness.
      this.persistSnapshot(event.data);
      return;
    }
    if (event.type === "tool/call") {
      this.sessionCalls(sessionId).set(String(event.data.callId), {
        turn: event.data.turn,
        step: event.data.step,
        callId: String(event.data.callId),
        name: event.data.name,
        args: event.data.arguments,
      });
      return;
    }
    if (event.type !== "tool/result") return;
    // The pairing record is dead once its result lands, whatever the outcome;
    // error results are never collected, so keeping the call would only leak.
    const callId = eventCallId(event);
    const calls = this.sessionCalls(sessionId);
    const call = callId === undefined ? undefined : calls.get(callId);
    if (callId !== undefined) {
      calls.delete(callId);
      if (calls.size === 0) this.calls.delete(sessionId);
    }
    const block = stringRecord(event.data.message.content[0]);
    if (
      call === undefined ||
      event.data.error !== undefined ||
      event.data.message.isError === true ||
      block?.isError === true
    )
      return;
    if (!this.shouldCollect(session)) return;
    this.collector(sessionId, call.turn).observe({
      toolName: call.name,
      args: call.args,
      result: eventResult(event),
      presentation: event.data.meta,
      origin: {
        sessionId,
        turn: call.turn,
        step: call.step,
        toolCallId: call.callId,
        toolName: call.name,
        agentId: sessionId,
        role: session.header.origin === "subagent" ? "subagent" : "parent",
      },
      ...(session.header.cwd === undefined
        ? {}
        : { workspaceRoot: session.header.cwd }),
      ...(this.config().tools.docsRoot === undefined
        ? {}
        : { documentationRoot: this.config().tools.docsRoot }),
    });
  }

  private shouldCollect(session: Session): boolean {
    const config = this.config().sources;
    return (
      config.enabled &&
      (session.header.origin === "subagent"
        ? config.collect.subagents
        : config.collect.parentAgent)
    );
  }

  private materialize(agent: Agent, turn: number): void {
    const config = this.config().sources;
    if (!config.enabled || !config.collect.persistTurnEvent) return;
    const sessionId = String(agent.id);
    const bundle = this.collector(sessionId, turn).snapshot();
    const previous = this.snapshots.get(sessionId)?.get(turn);
    if (JSON.stringify(previous) !== JSON.stringify(bundle)) {
      if (!this.persistSnapshot(bundle)) return;
      this.sessionSnapshots(sessionId).set(turn, bundle);
    }
    // The plugin-owned snapshot (or its earlier copy) now mirrors the collector;
    // bundles() falls back to the snapshot, so the collector can go.
    const byTurn = this.collectors.get(sessionId);
    if (byTurn !== undefined) {
      byTurn.delete(turn);
      if (byTurn.size === 0) this.collectors.delete(sessionId);
    }
  }

  private startSubagent(info: SubagentInfo): void {
    const config = this.config().sources;
    if (!config.enabled || !config.collect.subagents) return;
    const child = this.ctx.sessions.get(SessionId(info.id));
    const initiatingParent = this.ctx.agents.currentInitiator();
    const parentId =
      child?.header.parentSession === undefined
        ? initiatingParent === undefined
          ? undefined
          : String(initiatingParent.id)
        : String(child.header.parentSession);
    if (parentId === undefined) return;
    const parentLineage = this.lineage.get(parentId);
    const parent = this.ctx.sessions.get(SessionId(parentId));
    const lineage: LineageRecord = {
      ...info,
      parentSessionId: parentId,
      rootSessionId: parentLineage?.rootSessionId ?? parentId,
      rootTurn:
        parentLineage?.rootTurn ??
        (parent === undefined ? 0 : currentTurn(parent)),
      reported: false,
    };
    this.lineage.set(info.id, lineage);
    if (child !== undefined) this.seed(child);
  }

  private endSubagent(info: SubagentInfo): void {
    const lineage = this.lineage.get(info.id);
    if (lineage === undefined) return;
    // The run is over: the report tool can no longer fire for it, so the
    // record dies with its end event instead of leaking per delegation.
    this.lineage.delete(info.id);
    const config = this.config().sources.subagents;
    const root = this.collector(lineage.rootSessionId, lineage.rootTurn);
    if (info.local && config.inheritSources) {
      for (const bundle of this.bundles(info.id)) {
        root.add(
          bundle.sources.map((source) => inheritedSource(source, lineage)),
        );
        if (!bundle.complete) {
          for (const incomplete of bundle.incompleteOrigins ?? [])
            root.markIncomplete(incomplete);
        }
      }
    } else if (!lineage.reported && config.markIncompleteOpaqueRuns) {
      root.markIncomplete({
        subagentRunId: lineage.runId,
        provider: lineage.provider,
        reason:
          "delegated provider did not expose structured source provenance",
      });
    }
  }

  private registerReportTool(): void {
    if (!this.config().sources.subagents.enableReportToolFallback) return;
    const definition = defineTool({
      name: QA_REPORT_SOURCES_TOOL,
      description:
        "Report the structured sources a run used so the QA answer can show provenance: a delegated run reports its own, and the answering agent reports what it read or fetched itself.",
      parameters: {
        sources: {
          type: "array",
          required: true,
          items: {
            type: "object",
            additionalProperties: false,
            properties: {
              kind: {
                type: "string",
                enum: [
                  "file",
                  "code",
                  "web",
                  "jira",
                  "confluence",
                  "knowledge",
                  "other",
                ],
                required: true,
              },
              title: { type: "string", required: true },
              uri: { type: "string" },
              path: { type: "string" },
              snippet: { type: "string" },
              locations: {
                type: "array",
                items: {
                  type: "object",
                  additionalProperties: false,
                  properties: {
                    path: { type: "string" },
                    lineStart: { type: "integer" },
                    lineEnd: { type: "integer" },
                    anchor: { type: "string" },
                    jiraKey: { type: "string" },
                    confluencePageId: { type: "string" },
                  },
                },
              },
              metadata: { type: "json" },
            },
          },
        },
      },
      output: {
        schema: {
          type: "object",
          additionalProperties: false,
          properties: { accepted: { type: "integer" } },
        },
        render: (_args, value) => [
          { type: "text", text: `Recorded ${value.accepted ?? 0} source(s).` },
        ],
      },
      execute: async (args, exec) => {
        const childId =
          exec.agent === undefined ? undefined : String(exec.agent.id);
        if (childId === undefined) return { accepted: 0 };
        const sourceConfig = this.config().sources;
        const validate = sourceConfig.subagents.validateReportedSources;
        const lineage = this.lineage.get(childId);
        const child = this.ctx.sessions.get(SessionId(childId));
        const turn = child === undefined ? 0 : currentTurn(child);
        // A report belongs to the delegated run it came from, and the turn that
        // started the run inherits it. Outside a run the report is the model's
        // own entry, and it lands in the reporting session's current turn,
        // exactly where a tool-derived source of that turn would: who may
        // report is not what `validateReportedSources` governs, that flag says
        // only that an entry has to carry an address, and it is applied to each
        // entry below. Refusing the channel here instead silently dropped every
        // report a chat agent filed for itself.
        const home =
          lineage !== undefined
            ? { sessionId: lineage.rootSessionId, turn: lineage.rootTurn }
            : child === undefined
              ? undefined
              : { sessionId: childId, turn };
        if (home === undefined) return { accepted: 0 };
        const origin: QaSourceOrigin = {
          sessionId: childId,
          turn,
          toolCallId: String(exec.callId),
          toolName: QA_REPORT_SOURCES_TOOL,
          agentId: childId,
          role: lineage === undefined ? "parent" : "subagent",
          ...(lineage === undefined
            ? {}
            : {
                subagentRunId: lineage.runId,
                subagentSessionId: childId,
              }),
        };
        const normalized = (args.sources as unknown[]).flatMap((candidate) => {
          const raw = stringRecord(candidate) as QaReportedSource | undefined;
          if (
            raw === undefined ||
            typeof raw.kind !== "string" ||
            typeof raw.title !== "string"
          )
            return [];
          const source = normalizeReportedSource(
            raw,
            origin,
            child?.header.cwd,
            {
              normalize: sourceConfig.dedupe.normalizeUrls,
              stripTrackingParams: sourceConfig.dedupe.stripTrackingParams,
            },
            { validate },
          );
          return source === null ? [] : [source];
        });
        this.collector(home.sessionId, home.turn).add(normalized);
        if (lineage !== undefined) lineage.reported = normalized.length > 0;
        return { accepted: normalized.length };
      },
    });
    this.disposers.push(this.ctx.tools.register(definition));
  }

  private collector(sessionId: string, turn: number): QaSourceCollector {
    const byTurn =
      this.collectors.get(sessionId) ?? new Map<number, QaSourceCollector>();
    this.collectors.set(sessionId, byTurn);
    let collector = byTurn.get(turn);
    if (collector === undefined) {
      const sourceConfig = this.config().sources;
      collector = new QaSourceCollector({
        sessionId,
        turn,
        registry: createDefaultSourceExtractorRegistry(
          sourceConfig.webSearch.promoteSearchResultsWithoutFetch
            ? sourceConfig.webSearch.maxPromotedPerSearch
            : 0,
          {
            normalize: sourceConfig.dedupe.normalizeUrls,
            stripTrackingParams: sourceConfig.dedupe.stripTrackingParams,
          },
        ),
        mergeFileRanges: sourceConfig.dedupe.mergeFileRanges,
      });
      const snapshot = this.snapshots.get(sessionId)?.get(turn);
      if (snapshot !== undefined) {
        collector.add([...snapshot.sources, ...(snapshot.discovered ?? [])]);
        for (const incomplete of snapshot.incompleteOrigins ?? [])
          collector.markIncomplete(incomplete);
      }
      byTurn.set(turn, collector);
    }
    return collector;
  }

  private sessionCalls(sessionId: string): Map<string, ToolCallRecord> {
    const calls =
      this.calls.get(sessionId) ?? new Map<string, ToolCallRecord>();
    this.calls.set(sessionId, calls);
    return calls;
  }

  private sessionSnapshots(sessionId: string): Map<number, QaTurnSources> {
    const snapshots =
      this.snapshots.get(sessionId) ?? new Map<number, QaTurnSources>();
    this.snapshots.set(sessionId, snapshots);
    return snapshots;
  }

  private hydrateStored(sessionId: string): void {
    if (this.snapshots.has(sessionId)) return;
    try {
      for (const bundle of this.store.list(sessionId)) {
        this.sessionSnapshots(sessionId).set(bundle.turn, bundle);
      }
    } catch (error) {
      this.onPersistenceError(error);
    }
  }

  private persistSnapshot(bundle: QaTurnSources): boolean {
    try {
      this.store.put(bundle);
      return true;
    } catch (error) {
      this.onPersistenceError(error);
      return false;
    }
  }
}
