import type { SessionFace } from "@deepseek-ai/dsh-api-session-controller/client";
import type { LegacyConversationSlice } from "@deepseek-ai/dsh-client-ui-chat/client";
import type { ConversationBinding } from "@deepseek-ai/dsh-client-ui-conversation/client";

export interface QaSessionAnalyticsSources {
  readonly projections: SessionFace["projections"];
  readonly conversation: ConversationBinding["snapshot"];
}

const CONTEXT_FIELDS = [
  "systemTokens",
  "toolsTokens",
  "messageTokens",
] as const;
const USAGE_FIELDS = [
  "uncachedInputTokens",
  "cacheReadTokens",
  "cacheWriteTokens",
  "outputTokens",
] as const;
const STATS_FIELDS = [
  "turns",
  "steps",
  "llmMs",
  "toolMs",
  "ttftMs",
  "ttftSteps",
  "decodeMs",
  "decodeTokens",
] as const;

function counter(source: unknown, key: string): number | undefined {
  if (typeof source !== "object" || source === null) return undefined;
  const value = (source as Record<string, unknown>)[key];
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : undefined;
}

function counters<Key extends string>(source: unknown, keys: readonly Key[]) {
  const result = {} as Record<Key, number>;
  for (const key of keys) {
    const value = counter(source, key);
    if (value === undefined) return undefined;
    result[key] = value;
  }
  return result;
}

export function readContextAnalytics(pressure: unknown, composition: unknown) {
  const estimate = counter(pressure, "projectedTokens");
  const used = estimate ?? counter(pressure, "pressureTokens");
  const limit = counter(pressure, "contextWindow") || undefined;
  const breakdown = counters(composition, CONTEXT_FIELDS);
  if (used === undefined && limit === undefined && breakdown === undefined)
    return undefined;
  return {
    used,
    limit,
    estimated: estimate !== undefined,
    occupancy:
      used === undefined || limit === undefined
        ? undefined
        : Math.min(100, (used / limit) * 100),
    breakdown,
  };
}

export function readTokenAnalytics(projection: unknown) {
  const usage = counters(projection, USAGE_FIELDS);
  if (usage === undefined) return undefined;
  const input =
    usage.uncachedInputTokens + usage.cacheReadTokens + usage.cacheWriteTokens;
  return {
    ...usage,
    total: input + usage.outputTokens,
    cacheHit:
      input === 0
        ? undefined
        : Math.min(
            Math.round((usage.cacheReadTokens / input) * 100),
            usage.cacheReadTokens === input ? 100 : 99,
          ),
  };
}

type SessionCounters = Record<(typeof STATS_FIELDS)[number], number>;

function sessionAnalytics(counts: SessionCounters, loadedOnly: boolean) {
  const {
    turns,
    steps,
    llmMs,
    toolMs,
    ttftMs,
    ttftSteps,
    decodeMs,
    decodeTokens,
  } = counts;
  return {
    turns,
    steps,
    llmMs,
    toolMs,
    firstTokenMs: ttftSteps > 0 ? ttftMs / ttftSteps : undefined,
    tokensPerSecond:
      decodeMs > 0 ? (decodeTokens * 1000) / decodeMs : undefined,
    loadedOnly,
  };
}

export function readSessionAnalytics(projection: unknown) {
  const stats = counters(projection, STATS_FIELDS);
  return stats === undefined ? undefined : sessionAnalytics(stats, false);
}

/** Older Hosts only expose settled nodes in the current history window. */
export function loadedSessionAnalytics(
  nodes: LegacyConversationSlice["nodes"],
) {
  const turns = new Set<number>();
  const stats: SessionCounters = {
    turns: 0,
    steps: 0,
    llmMs: 0,
    toolMs: 0,
    ttftMs: 0,
    ttftSteps: 0,
    decodeMs: 0,
    decodeTokens: 0,
  };
  for (const node of nodes) {
    if (node.kind === "tool-result" && node.callTime !== null)
      stats.toolMs += Math.max(0, node.time - node.callTime);
    if (node.kind !== "assistant") continue;
    turns.add(node.turn);
    stats.steps++;
    const timing = node.timing;
    if (timing === undefined) continue;
    const { stepStartTime, firstTokenTime, completedTime } = timing;
    if (stepStartTime !== null)
      stats.llmMs += Math.max(0, completedTime - stepStartTime);
    if (firstTokenTime === null) continue;
    if (stepStartTime !== null) {
      stats.ttftMs += Math.max(0, firstTokenTime - stepStartTime);
      stats.ttftSteps++;
    }
    const output = counter(node.usage, "outputTokens");
    if (output !== undefined && completedTime > firstTokenTime) {
      stats.decodeMs += completedTime - firstTokenTime;
      stats.decodeTokens += output;
    }
  }
  return stats.steps === 0 && stats.toolMs === 0
    ? undefined
    : sessionAnalytics({ ...stats, turns: turns.size }, true);
}
