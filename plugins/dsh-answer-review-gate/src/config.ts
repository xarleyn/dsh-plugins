/**
 * Configuration surface of the dsh-answer-review-gate plugin.
 *
 * The Schemastery schema (`AnswerReviewGateConfigSchema`) is the user-facing
 * contract exposed through the Cordis named `Config` export;
 * `resolveAnswerReviewGateConfig` normalizes raw config into fully defaulted,
 * clamped values, so the gate never handles optional fields or unsafe limits.
 * Every field is documented — this is the deployment contract (`SPEC.md`,
 * "Proposed configuration").
 */

import type { Volatile } from "@deepseek-ai/cordis";
import z from "@deepseek-ai/schemastery";

import {
  REVIEWER_READ_ONLY_TOOLS,
  restrictReviewerTools,
} from "./reviewer-tools.js";

import type { WorkbookReviewRoute } from "./private-workbook-review.js";
import type { ConnectorEvidenceRule } from "./adapters/connector-evidence.js";

/** Raw user-facing configuration. */
export interface AnswerReviewGateConfig {
  readonly workbookReview?: WorkbookReviewRoute | null;
  readonly connectorEvidence?: {
    origin: string;
    jiraProjects?: string[];
    confluenceSpaces?: string[];
  }[];
  /** Master switch; when false the gate registers no listeners at all. */
  readonly enabled?: boolean;
  readonly reviewer?: {
    /**
     * `domain-expert` runs the reviewer domain configured in
     * dsh-domain-experts by stable domain id. `subagent` starts a native
     * reviewer child from this plugin's own persona/route settings.
     */
    readonly backend?: "domain-expert" | "subagent";
    /** Reviewer domain id for the `domain-expert` backend (stable id, not a display name). */
    readonly domain?: string;
    /** Subagent provider name for the `subagent` backend. */
    readonly provider?: string;
    /** Optional model override for the `subagent` backend. */
    readonly model?: string;
    /** Optional provider route override for the `subagent` backend. */
    readonly route?: string;
    /** Optional reasoning-effort override for the `subagent` backend. */
    readonly reasoningEffort?: string;
    /**
     * Persona instruction for the `subagent` reviewer child, delivered as the
     * first block of its task prompt (the Host accepts no per-child persona).
     */
    readonly persona?: string;
    /**
     * Agent Preset id for the `subagent` reviewer child. This is where a
     * reviewer's persona and tool set live on this Host: a per-run tool
     * filter no longer exists, so a preset (from a provider that does not
     * inherit the parent's composition) is the only way to scope the child's
     * tools. The preset must exist in the Host's agent-presets registry.
     */
    readonly agentPreset?: string;
    /**
     * Operator-approved names. Without enforcement the list remains advisory.
     */
    readonly allowedTools?: string[];
    /** Apply the list to tool dispatch on this reviewer and its managed workers. */
    readonly enforceAllowedTools?: boolean;
    /**
     * Wall-clock budget for one review round in milliseconds, covering the
     * whole `review()` call including its one bounded capture-recovery
     * attempt. When it expires the round ends as a reviewer failure under the
     * configured failure policy instead of holding the user's turn open while
     * a stuck reviewer never answers. `0` disables the deadline. Transport
     * retries stay with the provider's own retry policy; the deadline adds
     * none.
     */
    readonly roundTimeoutMs?: number;
  };
  /** Review/revision rounds per user turn before the failure policy applies (clamped 1-10). */
  readonly maxReviewRounds?: number;
  /** Domain-expert reviewer limits; zero keeps the legacy unbounded contract. */
  readonly maxToolCallsPerRound?: number;
  readonly maxConsecutiveRefusalsPerRound?: number;
  readonly reviewTimeoutMs?: number;
  /**
   * What happens when the review could not complete (reviewer failure or
   * rounds exhausted): `open` allows the answer, `warn` allows it with a
   * mandatory unverified-answer qualification, `closed` demands a revision
   * or an explicit unverified-answer notice. Reviewer failure is never
   * converted into a PASS.
   */
  readonly failMode?: "open" | "warn" | "closed";
  /**
   * Suppress review while background delegations of the session are still
   * pending; an interim "waiting for research" turn is then never reviewed.
   */
  readonly trackBackgroundDelegations?: boolean;
  /** Candidates shorter than this many characters are not reviewed (clamped >= 1). */
  readonly minCandidateChars?: number;
  /**
   * Session-id substrings whose agents are never reviewed. Reviewer children
   * are exempt structurally (they are subagents), this list is for
   * special-casing top-level agents.
   */
  readonly excludedAgents?: string[];
  readonly waiver?: {
    /** Register and honor the explicit `/no-review <request>` command. */
    readonly enabled?: boolean;
    /** Permit a waiver while `failMode` is `closed`. Off by default. */
    readonly allowedInClosedMode?: boolean;
  };
  readonly audit?: {
    /** Keep an in-memory ring of review decisions. */
    readonly enabled?: boolean;
    /** Ring capacity (clamped 10-10_000). */
    readonly maxEntries?: number;
  };
}

/** Settings-backed fields arrive as live references; plain callers remain supported. */
export type LiveAnswerReviewGateConfig = {
  readonly [K in keyof AnswerReviewGateConfig]:
    AnswerReviewGateConfig[K] | Volatile<AnswerReviewGateConfig[K]>;
};

/** Read one operation's settings without retaining a stale numeric budget. */
export function snapshotAnswerReviewGateConfig(
  config: AnswerReviewGateConfig | LiveAnswerReviewGateConfig | undefined,
): AnswerReviewGateConfig {
  const snapshot: Record<string, unknown> = {};
  for (const [key, member] of Object.entries(config ?? {})) {
    const value =
      typeof member === "object" &&
      member !== null &&
      "get" in member &&
      typeof member.get === "function"
        ? member.get()
        : member;
    if (value !== undefined) snapshot[key] = value;
  }
  return snapshot as AnswerReviewGateConfig;
}

/** Fully defaulted, clamped configuration used by the gate. */
export interface ResolvedAnswerReviewGateConfig {
  readonly workbookReview?: WorkbookReviewRoute | null;
  readonly connectorEvidence?: readonly ConnectorEvidenceRule[];
  readonly enabled: boolean;
  readonly reviewer: {
    readonly backend: "domain-expert" | "subagent";
    readonly domain: string;
    readonly provider: string;
    readonly model: string;
    readonly route: string;
    readonly reasoningEffort: string;
    readonly persona: string;
    readonly agentPreset: string;
    readonly allowedTools: readonly string[];
    readonly enforceAllowedTools?: boolean;
    /** 0 disables the per-round review deadline. */
    readonly roundTimeoutMs: number;
  };
  readonly maxReviewRounds: number;
  readonly maxToolCallsPerRound: number;
  readonly maxConsecutiveRefusalsPerRound: number;
  readonly reviewTimeoutMs: number;
  readonly failMode: "open" | "warn" | "closed";
  readonly trackBackgroundDelegations: boolean;
  readonly minCandidateChars: number;
  readonly excludedAgents: readonly string[];
  readonly waiver: {
    readonly enabled: boolean;
    readonly allowedInClosedMode: boolean;
  };
  readonly audit: {
    readonly enabled: boolean;
    readonly maxEntries: number;
  };
}

/** Defaults a deployment gets with an empty config block. */
export const ANSWER_REVIEW_GATE_DEFAULTS: ResolvedAnswerReviewGateConfig = {
  enabled: true,
  reviewer: {
    backend: "domain-expert",
    domain: "answer-reviewer",
    provider: "spawn",
    model: "",
    route: "",
    reasoningEffort: "",
    persona: "",
    agentPreset: "",
    allowedTools: REVIEWER_READ_ONLY_TOOLS,
    enforceAllowedTools: false,
    // Healthy review rounds on the reference stand complete within minutes;
    // the observed pathology was a reviewer that never answered for 16-18
    // minutes while the user's turn stayed open. Ten minutes per round is
    // several times the healthy duration and still bounds the turn.
    roundTimeoutMs: 600_000,
  },
  maxReviewRounds: 3,
  maxToolCallsPerRound: 0,
  maxConsecutiveRefusalsPerRound: 0,
  reviewTimeoutMs: 0,
  failMode: "warn",
  trackBackgroundDelegations: true,
  minCandidateChars: 80,
  excludedAgents: [],
  waiver: {
    enabled: true,
    allowedInClosedMode: false,
  },
  audit: {
    enabled: true,
    maxEntries: 500,
  },
};

function clampInteger(
  value: number | undefined,
  min: number,
  max: number,
  fallback: number,
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(value)));
}

function cleanString(value: string | undefined, fallback: string): string {
  if (typeof value !== "string") return fallback;
  return value.trim();
}

function cleanList(value: readonly string[] | undefined): readonly string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter((item) => item !== "");
}

function oneOf<T extends string>(
  value: unknown,
  allowed: readonly T[],
  fallback: T,
): T {
  return typeof value === "string" &&
    (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

/**
 * Clamp the per-round review deadline. `0` is an explicit opt-out and passes
 * through; junk values fall back to the default, and real values are bounded
 * so a mistyped setting can neither disable the deadline silently nor pin a
 * review to a sub-second budget.
 */
function clampRoundTimeout(value: number | undefined): number {
  if (value === 0) return 0;
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return ANSWER_REVIEW_GATE_DEFAULTS.reviewer.roundTimeoutMs;
  }
  return Math.min(1_800_000, Math.max(10_000, Math.floor(value)));
}

/** Normalize raw config into fully defaulted, clamped values. */
export function resolveAnswerReviewGateConfig(
  raw: AnswerReviewGateConfig | undefined,
): ResolvedAnswerReviewGateConfig {
  const entry = raw ?? {};
  const reviewer = entry.reviewer ?? {};
  const waiver = entry.waiver ?? {};
  const audit = entry.audit ?? {};
  const defaults = ANSWER_REVIEW_GATE_DEFAULTS;
  return {
    enabled: entry.enabled !== false,
    ...(entry.workbookReview ? { workbookReview: entry.workbookReview } : {}),
    ...(entry.connectorEvidence?.length
      ? {
          connectorEvidence: entry.connectorEvidence.map((rule) => ({
            origin: rule.origin.trim().replace(/\/$/u, ""),
            jiraProjects: cleanList(rule.jiraProjects).map((key) =>
              key.toUpperCase(),
            ),
            confluenceSpaces: cleanList(rule.confluenceSpaces).map((key) =>
              key.toUpperCase(),
            ),
          })),
        }
      : {}),
    reviewer: {
      backend: oneOf(
        reviewer.backend,
        ["domain-expert", "subagent"],
        defaults.reviewer.backend,
      ),
      domain: cleanString(reviewer.domain, defaults.reviewer.domain),
      provider: cleanString(reviewer.provider, defaults.reviewer.provider),
      model: cleanString(reviewer.model, ""),
      route: cleanString(reviewer.route, ""),
      reasoningEffort: cleanString(reviewer.reasoningEffort, ""),
      persona: cleanString(reviewer.persona, ""),
      agentPreset: cleanString(reviewer.agentPreset, ""),
      // An unset list means the read-only default; a set one is honoured only
      // for the names a reviewer may hold at all.
      allowedTools:
        reviewer.allowedTools === undefined
          ? REVIEWER_READ_ONLY_TOOLS
          : restrictReviewerTools(reviewer.allowedTools),
      enforceAllowedTools: reviewer.enforceAllowedTools === true,
      roundTimeoutMs: clampRoundTimeout(reviewer.roundTimeoutMs),
    },
    maxReviewRounds: clampInteger(
      entry.maxReviewRounds,
      1,
      10,
      defaults.maxReviewRounds,
    ),
    maxToolCallsPerRound: clampInteger(
      entry.maxToolCallsPerRound,
      0,
      10_000,
      0,
    ),
    maxConsecutiveRefusalsPerRound: clampInteger(
      entry.maxConsecutiveRefusalsPerRound,
      0,
      100,
      0,
    ),
    reviewTimeoutMs: clampInteger(entry.reviewTimeoutMs, 0, 3_600_000, 0),
    failMode: oneOf(
      entry.failMode,
      ["open", "warn", "closed"],
      defaults.failMode,
    ),
    trackBackgroundDelegations: entry.trackBackgroundDelegations !== false,
    minCandidateChars: clampInteger(
      entry.minCandidateChars,
      1,
      1_000_000,
      defaults.minCandidateChars,
    ),
    excludedAgents: cleanList(entry.excludedAgents),
    waiver: {
      enabled: waiver.enabled !== false,
      allowedInClosedMode: waiver.allowedInClosedMode === true,
    },
    audit: {
      enabled: audit.enabled !== false,
      maxEntries: clampInteger(
        audit.maxEntries,
        10,
        10_000,
        defaults.audit.maxEntries,
      ),
    },
  };
}

export const AnswerReviewGateConfigSchema: z<
  AnswerReviewGateConfig,
  LiveAnswerReviewGateConfig
> = z
  .object({
    workbookReview: z
      .union([
        z.object({
          provider: z.string(),
          model: z.string(),
          workflowTool: z.string(),
          skill: z.string(),
        }),
        z.const(null),
      ])
      .default(null),
    connectorEvidence: z
      .array(
        z.object({
          origin: z.string().default(""),
          jiraProjects: z.array(z.string()).default([]),
          confluenceSpaces: z.array(z.string()).default([]),
        }),
      )
      .default([])
      .description(
        "Exact HTTPS origins and Jira projects or Confluence spaces whose results may be delegated to the configured reviewer. Empty by default. Keep protected projects and spaces out of this list.",
      )
      .volatile(),
    enabled: z
      .boolean()
      .default(true)
      .description("Enable the independent answer review gate."),
    reviewer: z
      .object({
        backend: z
          .union([z.const("domain-expert"), z.const("subagent")])
          .default("domain-expert")
          .description(
            "Reviewer backend: a dsh-domain-experts domain or a native subagent child.",
          ),
        domain: z
          .string()
          .default("answer-reviewer")
          .description(
            "Reviewer domain id in dsh-domain-experts (stable id, not a display name).",
          ),
        provider: z
          .string()
          .default("spawn")
          .description("Subagent provider name for the subagent backend."),
        model: z
          .string()
          .default("")
          .description("Model override for the subagent reviewer."),
        route: z
          .string()
          .default("")
          .description("Provider route override for the subagent reviewer."),
        reasoningEffort: z
          .string()
          .default("")
          .description("Reasoning-effort override for the subagent reviewer."),
        persona: z
          .string()
          .default("")
          .description(
            "Persona instruction for the subagent reviewer, delivered as the first block of its task prompt.",
          ),
        agentPreset: z
          .string()
          .default("")
          .description(
            "Agent Preset id for a native reviewer on a provider that supports independent composition. Enable enforceAllowedTools to limit the tools available throughout the review.",
          ),
        allowedTools: z
          .array(z.string())
          .default([...REVIEWER_READ_ONLY_TOOLS])
          .description(
            "Operator-approved reviewer tool names. With enforceAllowedTools enabled the list limits both the reviewer and its local workers. Include each trusted delegation tool or alias required by the reviewer.",
          ),
        enforceAllowedTools: z
          .boolean()
          .default(false)
          .description(
            "Enforce allowedTools for both reviewer backends and their local workers. Native structured output remains available. A Host or provider without enforcement fails before review.",
          ),
        roundTimeoutMs: z
          .number()
          .default(600_000)
          .description(
            "Wall-clock budget for one review round in milliseconds (10000-1800000; 0 disables). An expired deadline ends the round under the failure policy instead of holding the turn open. The deadline adds no retries of its own.",
          ),
      })
      .default({
        backend: "domain-expert",
        domain: "answer-reviewer",
        provider: "spawn",
        model: "",
        route: "",
        reasoningEffort: "",
        persona: "",
        agentPreset: "",
        allowedTools: [...REVIEWER_READ_ONLY_TOOLS],
        enforceAllowedTools: false,
        roundTimeoutMs: 600_000,
      })
      .volatile(),
    maxReviewRounds: z
      .number()
      .default(3)
      .description(
        "Review/revision rounds per user turn before the failure policy applies (1-10).",
      )
      .volatile(),
    failMode: z
      .union([z.const("open"), z.const("warn"), z.const("closed")])
      .default("warn")
      .description("Behavior when the review could not complete.")
      .volatile(),
    maxToolCallsPerRound: z
      .number()
      .default(0)
      .description(
        "Domain-expert review: completed tool calls per round before cancelling its activation (0 disables, max 10000). Requires bounded-review support in domain-experts.",
      )
      .volatile(),
    maxConsecutiveRefusalsPerRound: z
      .number()
      .default(0)
      .description(
        "Domain-expert review: consecutive tool errors before cancelling its activation (0 disables, max 100). A successful call resets the streak.",
      )
      .volatile(),
    reviewTimeoutMs: z
      .number()
      .default(0)
      .description(
        "Domain-expert review: wall-clock budget per round in milliseconds, including result capture recovery (0 disables, max 3600000). Budget exhaustion is a review failure, never PASS.",
      )
      .volatile(),
    trackBackgroundDelegations: z
      .boolean()
      .default(true)
      .description(
        "Suppress review while the session's background delegations are pending.",
      ),
    minCandidateChars: z
      .number()
      .default(80)
      .description(
        "Candidates shorter than this many characters skip review (>= 1).",
      ),
    excludedAgents: z
      .array(z.string())
      .default([])
      .description("Session-id substrings that are never reviewed."),
    waiver: z
      .object({
        enabled: z
          .boolean()
          .default(true)
          .description(
            "Register and honor the explicit /no-review command for one request.",
          ),
        allowedInClosedMode: z
          .boolean()
          .default(false)
          .description("Allow user review waivers while failMode is closed."),
      })
      .default({ enabled: true, allowedInClosedMode: false }),
    audit: z
      .object({
        enabled: z
          .boolean()
          .default(true)
          .description("Keep an in-memory audit ring of review decisions."),
        maxEntries: z
          .number()
          .default(500)
          .description("Audit ring capacity (10-10000)."),
      })
      .default({ enabled: true, maxEntries: 500 }),
  })
  .description("Independent answer review gate configuration.");
