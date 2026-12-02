/** The source of a resolved queue ceiling. */
export type QaQueueSlotsLayer = "account" | "subrole" | "deployment";

export interface QaQueueSlotsPolicy {
  readonly limit: number;
  readonly layer: QaQueueSlotsLayer;
}

/**
 * An explicit account limit wins. Otherwise use the most permissive limit
 * among the account's enabled roles. An unset role uses the deployment's
 * number, and 0 means unlimited at every layer.
 */
export function resolveQueueSlots(layers: {
  readonly account?: number | undefined;
  readonly subroles: readonly (number | undefined)[];
  readonly deployment: number;
}): QaQueueSlotsPolicy {
  if (layers.account !== undefined)
    return Object.freeze({ limit: layers.account, layer: "account" });

  let best: QaQueueSlotsPolicy | undefined;
  for (const subrole of layers.subroles) {
    const limit = subrole ?? layers.deployment;
    const layer = subrole === undefined ? "deployment" : "subrole";
    if (limit === 0) return Object.freeze({ limit, layer });
    if (best === undefined || limit > best.limit) best = { limit, layer };
  }
  return Object.freeze(
    best ?? { limit: layers.deployment, layer: "deployment" },
  );
}
