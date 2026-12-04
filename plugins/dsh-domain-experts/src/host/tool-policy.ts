import { randomUUID } from "node:crypto";
import type { Context } from "@deepseek-ai/cordis";
import * as reviewKit from "@yadsh/dsh-plugin-kit/review-foreground";
import { SessionId } from "@deepseek-ai/dsh-session/types";
import type {
  SubagentActivation,
  SubagentActivationSpec,
} from "@deepseek-ai/dsh-subagent";
import type { SubagentsFace } from "./execution.js";
import { DomainExpertsError, unsupportedCapability } from "./errors.js";
import {
  expertExecutionBudget,
  type ExpertExecutionBudget,
} from "./execution-budget.js";

export interface ExpertToolFilter {
  readonly allow: readonly string[];
  readonly deny: readonly string[];
}

/** Apply a local child's restriction before its first prompt can be submitted. */
export async function startRestrictedExpert(
  ctx: Context,
  subagents: SubagentsFace,
  spec: SubagentActivationSpec,
  filter?: ExpertToolFilter,
  budget?: ExpertExecutionBudget,
): Promise<SubagentActivation> {
  if (
    filter === undefined &&
    budget === undefined &&
    spec.outputSchema === undefined
  )
    return subagents.startActivation(spec);
  // Only a local managed provider accepts a reserved child identity. A remote
  // backend cannot be constrained through this process's agent context.
  if (subagents.getProvider(spec.provider)?.prepareContinuable === undefined) {
    throw unsupportedCapability(
      spec.provider,
      "tool policy",
      "the expert needs a local managed child with a scoped tool registry",
    );
  }
  const childId = SessionId(randomUUID());
  if (
    budget?.allowedTools &&
    typeof reviewKit.installReviewToolPolicy !== "function"
  )
    throw unsupportedCapability(
      spec.provider,
      "tool policy",
      "the installed plugin kit cannot enforce the reviewer's tool policy",
    );
  let applied = false;
  const unsubscribe = ctx.on("agent/created", ({ agent }) => {
    if (agent.id !== childId) return;
    try {
      if (spec.outputSchema !== undefined)
        reviewKit.installForegroundReview(
          agent.ctx as unknown as reviewKit.ForegroundReviewContext,
          agent,
        );
      // The Host composes the preset before this serial lifecycle event and
      // submits the initial prompt only after it. The restriction belongs to
      // the child's context, so its teardown and concurrent siblings remain
      // the Host's responsibility. Unknown names refuse the creation.
      if (filter !== undefined) {
        const tools = agent.ctx.tools;
        const restriction = {
          allow: [...filter.allow],
          ...(filter.deny.length === 0 ? {} : { deny: [...filter.deny] }),
        };
        try {
          tools.restrict(restriction);
        } catch (cause) {
          // Host masks inherited tools; a preset's OWN tools are deliberately
          // outside restrict(). Validate allowed local names against this child.
          if (
            typeof tools.get !== "function" ||
            typeof tools.guard !== "function"
          )
            throw cause;
          if ([...filter.allow, ...filter.deny].includes("run_code"))
            throw cause;
          const inheritedAllow: string[] = [];
          const inheritedDeny: string[] = [];
          for (const name of filter.allow) {
            try {
              tools.restrict({ allow: [name] })();
              inheritedAllow.push(name);
            } catch (error) {
              if (tools.get(name, agent) === undefined) throw error;
            }
          }
          for (const name of filter.deny) {
            try {
              tools.restrict({ deny: [name] })();
              inheritedDeny.push(name);
            } catch {
              // Local and future tools remain denied by the scoped guard below.
            }
          }
          tools.restrict({
            allow: inheritedAllow,
            ...(inheritedDeny.length === 0 ? {} : { deny: inheritedDeny }),
          });
        }
        if (filter.deny.length > 0) {
          if (typeof tools.guard !== "function")
            throw new Error(
              "The Host cannot enforce scoped expert tool denials.",
            );
          const denied = new Set(filter.deny);
          tools.guard((execution) =>
            denied.has(execution.name)
              ? "This tool is denied by the expert's configured tool policy."
              : undefined,
          );
        }
      }
      if (budget?.allowedTools)
        reviewKit.installReviewToolPolicy(
          agent.ctx as unknown as reviewKit.ForegroundReviewContext,
          agent,
          budget.allowedTools,
        );
      if (spec.outputSchema !== undefined && filter !== undefined) {
        const allowed = new Set(filter.allow);
        agent.ctx.tools.guard?.(({ name }) =>
          name === "structured_output" || allowed.has(name)
            ? undefined
            : "This tool is outside the reviewer's configured tool policy.",
        );
      }
      applied = true;
    } catch (cause) {
      throw new DomainExpertsError(
        "WORKER_UNAVAILABLE",
        `The expert's tool policy could not be applied: ${cause instanceof Error ? cause.message : String(cause)}`,
        { cause },
      );
    }
  });
  const executionBudget =
    budget === undefined
      ? undefined
      : expertExecutionBudget(ctx, childId, budget);
  try {
    const activation = await subagents.startActivation({ ...spec, childId });
    if (!applied || activation.childId !== childId) {
      await activation.dispose();
      throw unsupportedCapability(
        spec.provider,
        "tool policy",
        "the provider did not create the reserved child under the scoped restriction",
      );
    }
    return executionBudget?.bind(activation) ?? activation;
  } catch (error) {
    executionBudget?.cleanup();
    throw error;
  } finally {
    unsubscribe();
  }
}
