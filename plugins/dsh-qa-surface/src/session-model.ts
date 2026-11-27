import type { Context } from "@deepseek-ai/cordis";
import type { Agent } from "@deepseek-ai/dsh-agent";
import { ReasoningEffortId } from "@deepseek-ai/dsh-llm";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import type { PluginLogger } from "@yadsh/dsh-plugin-log";
import {
  assertModelPairAvailable,
  projectModelCatalog,
  replaceModelPair,
  type ModelSelectionFacts,
  type QaSessionModelPolicy,
} from "./access/model-policy.js";
import type { QaModelPair, QaModelReplacement } from "./types.js";

/** Host selection is durable and can differ from immutable agent creation options. */
export function sessionModelSelection(
  agent: Pick<Agent, "model" | "options">,
): ModelSelectionFacts {
  const { provider, model, reasoningEffort } =
    agent.model?.current() ?? agent.options;
  return {
    ...(provider === undefined ? {} : { provider }),
    ...(model === undefined ? {} : { model }),
    ...(reasoningEffort === undefined ? {} : { reasoningEffort }),
  };
}

/**
 * Put one fresh session on the pair its model policy names.
 *
 * The check runs here rather than after the selection because the Host answers
 * an unknown model by failing the first question of the chat, in words that
 * name neither the pair nor the policy it came from. Refusing at the door keeps
 * the chat uncreated and the operator's journal on the same line as the reason.
 *
 * Absent pair means no layer of the policy spoke: the session keeps whatever
 * the Host's own default composition gives it.
 *
 * @param ctx - the Host context, for the model catalog and the selection.
 * @param sessionId - the session the Host just created.
 * @param policy - the resolved policy of this session.
 * @param logger - where the applied pair is recorded, with its layer.
 * @returns the pair the session was put on, or `undefined` when none applied.
 */
export async function applySessionModelPolicy(
  ctx: Context,
  sessionId: SessionId,
  policy: QaSessionModelPolicy,
  logger: PluginLogger,
): Promise<QaModelPair | undefined> {
  const pair = policy.pair;
  if (pair === undefined) return undefined;
  assertModelPairAvailable(
    pair,
    projectModelCatalog(await ctx.sessionController.modelCatalog()),
  );
  await ctx.sessionController.selectModel({
    sessionId,
    provider: pair.provider,
    model: pair.model,
    ...(pair.reasoningEffort === undefined
      ? {}
      : { reasoningEffort: pair.reasoningEffort }),
  });
  logger.info("session.model-selected", {
    sessionId: String(sessionId),
    provider: pair.provider,
    model: pair.model,
    layer: policy.layer ?? "deployment",
    ...(policy.redirectedFrom === undefined
      ? {}
      : {
          replacedProvider: policy.redirectedFrom.provider,
          replacedModel: policy.redirectedFrom.model,
        }),
  });
  return pair;
}

const pendingMigrations = new WeakMap<
  Pick<Agent["model"], "select">,
  Promise<void>
>();

/** Migrate an idle owned chat to the explicitly redirected, granted model. */
export async function reconcileSessionModelPolicy(
  ctx: Context,
  sessionId: SessionId,
  policy: QaSessionModelPolicy,
  current: {
    readonly status: string;
    readonly options: ModelSelectionFacts;
    readonly model?: Pick<Agent["model"], "select">;
    readonly runMaintenance?: Agent["runMaintenance"];
  },
  replacements: readonly QaModelReplacement[],
  logger: PluginLogger,
): Promise<boolean> {
  const { provider, model } = current.options;
  const modelStore = current.model;
  if (
    current.status !== "idle" ||
    current.runMaintenance === undefined ||
    modelStore === undefined ||
    provider === undefined ||
    model === undefined
  )
    return false;
  const old = { provider, model };
  const redirected = replaceModelPair(old, replacements);
  if (redirected === old || redirected === undefined) return false;

  const granted = [policy.pair, ...(policy.allowedModels ?? [])].find(
    (pair) =>
      pair?.provider === redirected.provider && pair.model === redirected.model,
  );
  if (granted === undefined) return false;

  const pending = pendingMigrations.get(modelStore);
  if (pending !== undefined) {
    await pending;
    return true;
  }

  const effort = granted.reasoningEffort ?? redirected.reasoningEffort;
  const selection = {
    provider: redirected.provider,
    model: redirected.model,
    ...(effort === undefined
      ? {}
      : { reasoningEffort: ReasoningEffortId(effort) }),
  };
  const migration = current.runMaintenance(async (signal) => {
    signal.throwIfAborted();
    assertModelPairAvailable(
      selection,
      projectModelCatalog(await ctx.sessionController.modelCatalog()),
    );
    await ctx.llm.resolveCallConfig(selection);
    signal.throwIfAborted();
    modelStore.select(selection);
  });
  pendingMigrations.set(modelStore, migration);
  try {
    await migration;
  } finally {
    pendingMigrations.delete(modelStore);
  }
  logger.info("session.model-migrated", {
    sessionId: String(sessionId),
    fromProvider: provider,
    fromModel: model,
    provider: redirected.provider,
    model: redirected.model,
  });
  return true;
}
