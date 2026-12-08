import { describe, expect, it, vi } from "vitest";
import { Session, SessionId } from "@deepseek-ai/dsh-session";
import { scopeTarget } from "@deepseek-ai/dsh-scope";
import {
  createAssistantMessage,
  createUserMessage,
} from "@deepseek-ai/dsh-llm";

import { apply } from "../src/index.js";
import type { GateHostContext } from "../src/index.js";
import type { GateAgent } from "../src/gate.js";
import type {
  DomainExpertsFace,
  ExpertRunOutcome,
  SubagentActivation,
  SubagentActivationSpec,
  SubagentsFace,
} from "../src/types.js";

interface CapturedEvent {
  readonly event: string;
  readonly handler: (payload: never) => unknown;
}

interface SteerRecord {
  readonly source: {
    readonly kind: string;
    readonly form: string;
    readonly summary: string;
  };
  readonly text: string;
}

function makeHost(services: Record<string, unknown>) {
  const events: CapturedEvent[] = [];
  const commands: unknown[] = [];
  const host: GateHostContext = {
    on(event, handler) {
      events.push({ event, handler: handler as (payload: never) => unknown });
      return () => {};
    },
    get: (service) => services[service],
    inject(serviceNames, callback) {
      if (!serviceNames.includes("commands")) return undefined;
      return callback({
        commands: {
          register(definition) {
            commands.push(definition);
            return () => {};
          },
        },
      });
    },
  };
  return { host, events, commands };
}

function dispatch(
  events: readonly CapturedEvent[],
  event: string,
  ...args: unknown[]
): Promise<unknown> {
  const captured = events.find((item) => item.event === event);
  if (captured === undefined) return Promise.resolve(undefined);
  return Promise.resolve(
    (captured.handler as (...p: unknown[]) => unknown)(...args),
  );
}

/** Flatten a steered UserMessage into the fields the assertions read. */
function steerText(message: unknown): string {
  const content = (message as { content: { type: string; text?: string }[] })
    .content;
  return content
    .map((block) => (block.type === "text" ? (block.text ?? "") : ""))
    .join("\n");
}

const EXPERT_PASS: ExpertRunOutcome = {
  ok: true,
  code: "",
  message: "",
  result: {
    status: "completed",
    summary: "No objections.",
    findings: [],
    conflicts: [],
  },
};

function domainFace(
  outcome: ExpertRunOutcome = EXPERT_PASS,
): DomainExpertsFace {
  return {
    testExpert: vi.fn(),
    reviewExpertBounded: () => Promise.resolve(outcome),
  };
}

function agentWithCandidate(sessionId: string, text: string) {
  const steers: { source: unknown; text: string }[] = [];
  const receipts: unknown[] = [];
  const events = [
    {
      type: "user/message",
      data: {
        source: { kind: "user" },
        content: [{ type: "text", text: "the question" }],
      },
    },
    {
      type: "assistant/message",
      data: {
        message: { content: [{ type: "text", text }] },
        stream: [],
      },
    },
  ];
  const agent: GateAgent = {
    id: sessionId,
    session: {
      header: { origin: "user" },
      surface: { nodes: [0, 1] },
      eventAt: (seq: number) => events[seq],
      snapshotEvents: () => events,
      append: (_type: string, data: { source: { receipt: unknown } }) => {
        receipts.push(data.source.receipt);
      },
    } as unknown as GateAgent["session"],
    steer: (message) => {
      steers.push({
        source: (message as { source: unknown }).source,
        text: steerText(message),
      });
    },
  };
  return Object.assign(agent, { steers, receipts });
}

async function runWiredGate(options: {
  readonly domainExperts?: DomainExpertsFace;
  readonly subagents?: SubagentsFace;
}) {
  const { host, events } = makeHost({
    // The key the provider registers (`ctx.domainExperts`, pinned by
    // dsh-domain-experts' own wiring test) — not its plugin id.
    domainExperts: options.domainExperts,
    subagents: options.subagents,
  });
  apply(host, {
    reviewer: { backend: "domain-expert" },
    minCandidateChars: 10,
  });
  const agent = agentWithCandidate(
    "session-9",
    "The runtime uses file locks around journal writes.",
  );
  await dispatch(events, "agent/turn-stopping", {
    agent,
    turn: 1,
    signal: new AbortController().signal,
  });
  return {
    events,
    agent,
    steers: (agent as unknown as { steers: SteerRecord[] }).steers,
  };
}

describe("plugin wiring", () => {
  it("runs the domain reviewer within the QA surface's trusted review scope", async () => {
    let active = false;
    let calls = 0;
    const { host, events } = makeHost({
      qaSurface: {
        async withAnswerReview<T>(
          sessionId: string,
          signal: AbortSignal,
          run: () => Promise<T>,
        ) {
          expect(sessionId).toBe("session-9");
          expect(signal.aborted).toBe(false);
          calls += 1;
          active = true;
          try {
            return await run();
          } finally {
            active = false;
          }
        },
      },
      domainExperts: {
        testExpert: vi.fn(),
        async reviewExpertBounded() {
          expect(active).toBe(true);
          return EXPERT_PASS;
        },
      },
    });
    apply(host, {
      reviewer: { backend: "domain-expert" },
      minCandidateChars: 10,
    });
    await dispatch(events, "agent/turn-stopping", {
      agent: agentWithCandidate(
        "session-9",
        "A supported answer with enough text.",
      ),
      turn: 1,
      signal: new AbortController().signal,
    });
    expect(calls).toBe(1);
    expect(active).toBe(false);
  });

  it("persists recovered review receipts through the native Session surface contract and replay", async () => {
    const session = Session.create(SessionId("native-review-demo"));
    session.append(
      "user/message",
      createUserMessage({
        source: { kind: "user" },
        content: [{ type: "text", text: "Explain file locks" }],
      }),
      { surfaceOp: "append" },
    );
    const answer = session.append(
      "assistant/message",
      {
        turn: 1,
        step: 1,
        message: createAssistantMessage({
          source: { provider: "demo-provider", model: "demo-model" },
          content: [
            { type: "text", text: "File locks serialize journal writes." },
          ],
        }),
        stream: [],
      },
      { surfaceOp: "append" },
    );
    let attempts = 0;
    const { host, events } = makeHost({
      domainExperts: domainFace({
        ...EXPERT_PASS,
        result: { ...EXPERT_PASS.result!, structured: true },
      }),
    });
    host.get = (service) =>
      service === "domainExperts"
        ? {
            reviewExpertBounded: async () => {
              attempts += 1;
              return {
                ...EXPERT_PASS,
                result: {
                  ...EXPERT_PASS.result!,
                  structured: attempts > 1,
                  status: attempts > 1 ? "completed" : "error",
                },
              };
            },
          }
        : undefined;
    apply(host, { minCandidateChars: 10 });
    const steers: unknown[] = [];
    await dispatch(events, "agent/turn-stopping", {
      agent: {
        id: String(session.id),
        session,
        steer: (message: unknown) => steers.push(message),
      },
      turn: 1,
      signal: new AbortController().signal,
    });
    const receipts = session
      .snapshotEvents()
      .filter(
        (event) =>
          event.type === "user/message" &&
          event.data.source.kind === "answer-review-status",
      );
    expect(
      receipts.map((event) =>
        event.type === "user/message" ? event.data.source : null,
      ),
    ).toMatchObject([
      { receipt: { candidateSeq: answer.seq, status: "reviewing" } },
      { receipt: { candidateSeq: answer.seq, status: "recovering" } },
      { receipt: { candidateSeq: answer.seq, status: "pass" } },
    ]);
    expect(
      receipts.every(
        (event) =>
          event.type === "user/message" &&
          event.surfaceOp === "append" &&
          event.sourceEventSeqs?.[0] === answer.seq,
      ),
    ).toBe(true);
    expect(steers).toHaveLength(0);
    const replay = Session.create(
      SessionId("native-review-replay"),
      session.snapshotEvents(),
    );
    expect(
      replay
        .snapshotEvents()
        .filter(
          (event) =>
            event.type === "user/message" &&
            event.data.source.kind === "answer-review-status",
        ),
    ).toEqual(receipts);
  });

  it("registers the lifecycle seams globally", () => {
    const { host, events, commands } = makeHost({});
    apply(host);
    expect(events.map((item) => item.event).sort()).toEqual([
      "agent/disposed",
      "agent/inbox/inserted",
      "agent/turn-stopping",
      "subagent/end",
      "subagent/start",
      "tools/result",
    ]);
    expect(commands).toMatchObject([
      {
        name: "no-review",
        input: { hint: "<request>", attachments: true },
        recordInput: false,
      },
    ]);
  });

  it("registers nothing when disabled", () => {
    const { host, events, commands } = makeHost({});
    apply(host, { enabled: false });
    expect(events).toHaveLength(0);
    expect(commands).toHaveLength(0);
  });

  it("reviews a candidate through the domain-expert backend and passes on PASS", async () => {
    const { steers } = await runWiredGate({ domainExperts: domainFace() });
    expect(steers).toHaveLength(0);
  });

  it("steers a notice-sourced answer-review message on REVISE findings", async () => {
    const { steers } = await runWiredGate({
      domainExperts: domainFace({
        ok: true,
        code: "",
        message: "",
        result: {
          status: "completed",
          summary: "One objection.",
          findings: [
            { claim: "Default is 512", evidence: [], confidence: "high" },
          ],
          conflicts: [],
        },
      }),
    });
    expect(steers).toHaveLength(1);
    const steer = steers[0]!;
    expect(steer.source).toMatchObject({
      kind: "answer-review",
      form: "notice",
    });
    expect(steer.text).toContain("Default is 512");
  });

  it("does not resurrect the plugin-id spelling of the reviewer service", async () => {
    // `domain-experts` is the plugin id and the settings namespace; the service
    // is registered as `domainExperts`. A service published under the kebab
    // spelling must not be treated as the reviewer backend — this is the
    // regression that made every review fail as "service is not loaded" while
    // the plugin ran next to this one.
    const { host, events } = makeHost({ "domain-experts": domainFace() });
    apply(host, {
      reviewer: { backend: "domain-expert" },
      minCandidateChars: 10,
    });
    const agent = agentWithCandidate(
      "session-9",
      "The runtime uses file locks around journal writes.",
    );
    await dispatch(events, "agent/turn-stopping", {
      agent,
      turn: 1,
      signal: new AbortController().signal,
    });
    expect(agent.steers[0]?.text).toContain("domain-experts-unavailable");
    expect(agent.receipts.at(-1)).toMatchObject({ status: "failure" });
  });

  it("degrades to the failure policy when the backend service is absent", async () => {
    const { agent, steers } = await runWiredGate({});
    expect(steers).toHaveLength(1);
    expect(steers[0]?.text).toContain("name the exact claim");
    expect(agent.receipts.at(-1)).toMatchObject({ status: "failure" });
  });

  it("reviews after a named native expert settles, including a fast activation whose tool result arrives late", async () => {
    const calls: [string, string, string][] = [];
    const { host, events } = makeHost({
      domainExperts: {
        testExpert: vi.fn(),
        reviewExpertBounded: (
          domainId: string,
          task: string,
          parentSessionId: string,
        ) => {
          calls.push([domainId, task, parentSessionId]);
          return Promise.resolve(EXPERT_PASS);
        },
      } satisfies DomainExpertsFace,
    });
    apply(host, {
      reviewer: { backend: "domain-expert" },
      minCandidateChars: 10,
    });

    const agent = agentWithCandidate(
      "session-9",
      "The runtime uses file locks around journal writes.",
    );
    const carrier = scopeTarget({}, agent);
    const run = { id: "child-1", runId: "run-1", parentSessionId: agent.id };
    const lifecycle = (event: string) =>
      events
        .find((item) => item.event === event)!
        .handler.call(carrier, run as never);
    lifecycle("subagent/start");
    await dispatch(events, "agent/turn-stopping", {
      agent,
      turn: 1,
      signal: new AbortController().signal,
    });
    expect(calls).toHaveLength(0);
    lifecycle("subagent/end");
    await dispatch(
      events,
      "tools/result",
      {
        name: "qa_subagent",
        agent: { id: "session-9" },
      },
      { isError: false, value: { kind: "activation", subagentId: "child-1" } },
    );
    await dispatch(events, "agent/inbox/inserted", {
      agent: { id: "session-9" },
      message: {
        source: {
          kind: "subagent-settled",
          senderSessionId: "child-1",
          summary: "done",
        },
      },
    });

    await dispatch(events, "agent/turn-stopping", {
      agent,
      turn: 1,
      signal: new AbortController().signal,
    });
    // The only child settled before the boundary, so the review ran.
    expect(calls).toHaveLength(1);
  });
});

// The subagent face participates only through the config switch; assert that
// a wired subagent backend reaches the face with the reviewed parent.
describe("plugin wiring: subagent backend", () => {
  it("starts the reviewer child against the reviewed agent", async () => {
    const started: SubagentActivationSpec[] = [];
    const face: SubagentsFace = {
      getProvider(name: string) {
        if (name !== "spawn") return undefined;
        return {
          name,
          capabilities: {
            agentOptions: true,
            agentPreset: true,
            outputSchema: true,
            depthLimit: true,
          },
          inheritsParentContext: true,
          prepareContinuable: () => {},
        };
      },
      async startActivation(
        spec: SubagentActivationSpec,
      ): Promise<SubagentActivation> {
        started.push(spec);
        await dispatch(events, "agent/created", {
          agent: {
            id: spec.childId,
            ctx: { tools: { get: () => undefined, guard: () => () => {} } },
          },
        });
        return Promise.resolve({
          childId: spec.childId!,
          result: Promise.resolve({
            stopReason: "completed",
            output: [],
            structured: { verdict: "pass", summary: "ok", issues: [] },
          }),
          dispose: () => {},
        });
      },
    };
    const { host, events } = makeHost({ subagents: face });
    apply(host, { reviewer: { backend: "subagent" }, minCandidateChars: 10 });
    const agent = agentWithCandidate(
      "session-9",
      "The runtime uses file locks around journal writes.",
    );
    await dispatch(events, "agent/turn-stopping", {
      agent,
      turn: 1,
      signal: new AbortController().signal,
    });
    expect(started).toHaveLength(1);
  });
});
