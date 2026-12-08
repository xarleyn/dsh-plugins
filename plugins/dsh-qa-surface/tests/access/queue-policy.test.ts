import { describe, expect, it } from "vitest";
import { resolveQueueSlots } from "../../src/access/queue-policy.js";

describe("the queue-slots chain", () => {
  it("uses the deployment's limit when there are no roles", () => {
    expect(
      resolveQueueSlots({
        subroles: [],
        deployment: 2,
      }),
    ).toEqual({ limit: 2, layer: "deployment" });
  });

  it("uses the highest effective role limit", () => {
    expect(
      resolveQueueSlots({ subroles: [undefined, 4, 10, 3], deployment: 2 }),
    ).toEqual({ limit: 10, layer: "subrole" });
    expect(resolveQueueSlots({ subroles: [1, 2], deployment: 10 })).toEqual({
      limit: 2,
      layer: "subrole",
    });
    expect(
      resolveQueueSlots({ subroles: [1, undefined], deployment: 2 }),
    ).toEqual({ limit: 2, layer: "deployment" });
  });

  it("puts the account above all roles", () => {
    expect(
      resolveQueueSlots({ account: 1, subroles: [4, 0], deployment: 2 }),
    ).toEqual({ limit: 1, layer: "account" });
  });

  it("treats zero as unlimited, including when a role inherits it", () => {
    expect(
      resolveQueueSlots({ account: 0, subroles: [4], deployment: 2 }),
    ).toEqual({ limit: 0, layer: "account" });
    expect(resolveQueueSlots({ subroles: [4, 0], deployment: 2 })).toEqual({
      limit: 0,
      layer: "subrole",
    });
    expect(
      resolveQueueSlots({ subroles: [4, undefined], deployment: 0 }),
    ).toEqual({ limit: 0, layer: "deployment" });
  });
});
