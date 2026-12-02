import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ToolExecution } from "@deepseek-ai/dsh-tools";
import { describe, expect, it } from "vitest";
import { QaAttestationError } from "../../src/attestation.js";
import { resolveConfig } from "../../src/resolve-config.js";
import { QaPolicyAdmission } from "../../src/secure-session.js";

/**
 * The Host materializes an agent on demand, so a chat restored from an earlier
 * Host run has a readable transcript and no agent. Attestation owns the resume:
 * without it the whole chat history in the sidebar is unopenable after every
 * restart.
 */
function world(
  options: {
    live?: boolean;
    research?: boolean;
    fail?: string;
    capability?: readonly string[];
    /** Tools the deployment does not mount, though its config names them. */
    unmounted?: readonly string[];
    /** Turn the sources feature on, including the reporter fallback. */
    sources?: boolean;
    /** How the question seam is configured, and what the policy may call. */
    questions?: "unsupported" | "interactive";
    allow?: readonly string[];
    /** The Host's words for an identity subagent routing owns. */
    routed?: string;
    migrate?: { enforceFixedModel: boolean };
  } = {},
) {
  const workspace = mkdtempSync(path.join(tmpdir(), "qa-resume-"));
  const session = {
    id: "session-cold",
    header: {
      id: "session-cold",
      cwd: workspace,
      createdAt: Date.now(),
      ...(options.research ? { agentPreset: "qa-research" } : {}),
    },
    surface: { nodes: [] },
    eventAt: () => undefined,
  };
  const restricted: string[][] = [];
  const hidden: string[][] = [];
  const activeMasks = new Set<string[]>();
  const guards: Array<(execution: ToolExecution) => string | undefined> = [];
  const toolNames = ["domain_expert", "subagent", "wait_agent", "job_output"];
  let onToolsChange: (() => void) | undefined;
  const mountTool = (name: string) => {
    toolNames.push(name);
    onToolsChange?.();
  };
  const oldModel = { provider: "local", model: "old" };
  const newModel = { provider: "local", model: "new" };
  let selected = oldModel;
  const selections: (typeof newModel)[] = [];
  const agent = {
    session,
    options: {},
    status: "idle",
    ...(options.migrate === undefined
      ? {}
      : {
          model: {
            current: () => selected,
            select: (pair: typeof newModel) => {
              selected = pair;
              selections.push(pair);
            },
          },
          runMaintenance: <T>(job: (signal: AbortSignal) => Promise<T>) =>
            job(new AbortController().signal),
        }),
    ctx: {
      on: (name: string, handler: () => void) => {
        if (name === "tools/change") onToolsChange = handler;
        return () => undefined;
      },
      tools: {
        guard: () => () => undefined,
        getAll: () =>
          toolNames
            .filter(
              (name) => ![...activeMasks].some((mask) => mask.includes(name)),
            )
            .map((name) => ({ name })),
        restrict: (request: { allow?: string[]; deny?: string[] }) => {
          if (request.allow) restricted.push([...request.allow]);
          if (!request.deny) return () => undefined;
          const mask = [...request.deny];
          hidden.push(mask);
          activeMasks.add(mask);
          onToolsChange?.();
          return () => {
            activeMasks.delete(mask);
            onToolsChange?.();
          };
        },
      },
      systemPrompt: { section: () => () => undefined },
    },
  };
  const resolved = { count: 0 };
  const logged: string[] = [];
  /** The level each line was written at — the two refusal classes differ there. */
  const levels: string[] = [];
  const logAt =
    (level: "warn" | "error") =>
    (...args: unknown[]): void => {
      levels.push(`${level} ${String(args[0])}`);
      logged.push(
        args
          .map((value) =>
            typeof value === "string" ? value : JSON.stringify(value),
          )
          .join(" "),
      );
    };
  const context = {
    on: () => () => undefined,
    agents: { get: () => (options.live === true ? agent : undefined) },
    llm: { resolveCallConfig: async (selection: unknown) => selection },
    sessionController: {
      modelCatalog: async () => ({
        groups: [{ id: newModel.provider, models: [{ id: newModel.model }] }],
      }),
      resolveAgent: async () => {
        resolved.count += 1;
        if (options.routed !== undefined) {
          return {
            error: { code: "session/agent-busy", message: options.routed },
          };
        }
        return options.fail === undefined
          ? { agent }
          : { error: { message: options.fail } };
      },
    },
    agentPresets: { composedPreset: () => undefined },
    workspaceRegistry: { get: () => ({ path: workspace }) },
    get: () => undefined,
    permissionPresets: {
      resolve: () => ({ sandbox: "read-only", approval: "never" }),
      current: () => "qa-read-only",
      set: () => undefined,
    },
    tools: {
      guard: (guard: (execution: ToolExecution) => string | undefined) => {
        guards.push(guard);
        return () => undefined;
      },
      get: (name: string) =>
        options.unmounted?.includes(name) === true ? undefined : {},
    },
  };
  const admission = new QaPolicyAdmission(
    context as never,
    () =>
      resolveConfig({
        session: {
          workspaceId: "workspace-1",
          ...(options.migrate === undefined
            ? {}
            : {
                ...newModel,
                modelReplacements: [{ from: oldModel, to: newModel }],
              }),
        },
        lockdown: {
          toolPolicy: { allow: [...(options.allow ?? ["read"])] },
          ...(options.migrate ?? {}),
        },
        sources:
          options.sources === true
            ? {
                enabled: true,
                subagents: {
                  inheritSources: true,
                  enableReportToolFallback: true,
                  markIncompleteOpaqueRuns: true,
                  validateReportedSources: false,
                },
              }
            : { enabled: false },
        ...(options.questions === undefined
          ? {}
          : { interaction: { questions: options.questions } }),
      }),
    {
      debug() {},
      info() {},
      warn: logAt("warn"),
      error: logAt("error"),
      close() {},
    } as never,
    undefined,
    undefined,
    options.capability === undefined
      ? undefined
      : async () =>
          ({
            // A role's effective list is a session fact: it narrows the pinned
            // deployment list and carries plugin internals the config never had.
            policy: {
              subroleId: "general",
              tools: options.capability,
              grantableTools: [],
              skills: [],
            },
            skills: [],
            skillMetadata: new Map(),
            adminPreview: false,
            createGrants: () => ({
              dispose: () => undefined,
              effectiveTools: () => options.capability,
            }),
          }) as never,
  );
  const delegationDenial = (name: string, args: unknown = {}) =>
    guards
      .map((guard) =>
        guard({ agent, name, arguments: args } as unknown as ToolExecution),
      )
      .find(Boolean);
  return {
    admission,
    restricted,
    hidden,
    resolved,
    logged,
    levels,
    selections,
    delegationDenial,
    mountTool,
  };
}

describe("agent materialization in policy admission", () => {
  it.each([false, true])(
    "replaces the retired model when reopening a chat with a fixed model of %s",
    async (enforceFixedModel) => {
      const { admission, selections } = world({
        migrate: { enforceFixedModel },
      });
      try {
        const proofs = await Promise.all([
          admission.secureSession("token", "session-cold"),
          admission.secureSession("token", "session-cold"),
        ]);
        expect(proofs.map((proof) => proof.modelMatches)).toEqual([true, true]);
        expect(selections).toEqual([{ provider: "local", model: "new" }]);
      } finally {
        admission.dispose();
      }
    },
  );

  it("resumes the agent of a session the Host has not materialized", async () => {
    const { admission, restricted, resolved } = world();
    const proof = await admission.secureSession("token", "session-cold");
    expect(resolved.count).toBe(1);
    expect(proof).toMatchObject({
      sessionId: "session-cold",
      toolPolicyLoaded: true,
      toolAllowList: ["read"],
    });
    // The policy is pinned on the RESUMED agent, not on a phantom.
    expect(restricted).toEqual([["read"]]);
    admission.dispose();
  });

  it("reinstates foreground-only delegation when reopening a QA Research session", async () => {
    const ordinary = world({
      allow: ["domain_expert", "subagent", "wait_agent", "job_output"],
    });
    const research = world({
      research: true,
      allow: ["domain_expert", "subagent", "wait_agent", "job_output"],
    });
    try {
      await ordinary.admission.secureSession("token", "session-cold");
      await research.admission.secureSession("token", "session-cold");
      expect(research.resolved.count).toBe(1);
      expect(research.hidden).toEqual([
        ["job_output", "subagent", "wait_agent"],
      ]);
      expect(research.restricted).toEqual([["domain_expert"]]);
      research.mountTool("job_list");
      expect(research.hidden.at(-1)).toEqual([
        "job_list",
        "job_output",
        "subagent",
        "wait_agent",
      ]);
      expect(research.delegationDenial("domain_expert")).toBeUndefined();
      expect(
        research.delegationDenial("domain_expert", { background: true }),
      ).toContain("current turn");
      expect(research.delegationDenial("job_output")).toContain("current turn");
      for (const legacy of [
        "qa_subagent",
        "qa_list_subagent_models",
        "subagent_fork",
        "research_corporate",
        "research_kb",
        "research_code",
      ]) {
        research.mountTool(legacy);
        expect(research.hidden.at(-1)).toContain(legacy);
        expect(research.delegationDenial(legacy)).toContain("current turn");
      }
      expect(ordinary.hidden).toEqual([]);
      expect(
        ordinary.delegationDenial("domain_expert", { background: true }),
      ).toBeUndefined();
    } finally {
      ordinary.admission.dispose();
      research.admission.dispose();
    }
  });

  it("keeps the live agent when the Host already holds one", async () => {
    const { admission, resolved } = world({ live: true });
    await expect(
      admission.secureSession("token", "session-cold"),
    ).resolves.toMatchObject({ sessionId: "session-cold" });
    expect(resolved.count).toBe(0);
    admission.dispose();
  });

  it("never pins a tool this deployment does not mount", async () => {
    // The sources fallback names this plugin's own reporter. A deployment that
    // turned the fallback on but does not mount the tool must lose the fallback,
    // not every chat: the policy may only name what the session can resolve.
    const { admission, restricted, logged } = world({
      live: true,
      sources: true,
      unmounted: ["qa_report_sources"],
    });
    const proof = await admission.secureSession("token", "session-cold");
    expect(proof.toolAllowList).toEqual(["read"]);
    expect(restricted).toEqual([["read"]]);
    expect(logged.join("\n")).toContain("sources.report-tool-unmounted");
    admission.dispose();
  });

  it("pins the reporter when the deployment does mount it", async () => {
    const { admission, restricted } = world({ live: true, sources: true });
    const proof = await admission.secureSession("token", "session-cold");
    expect(proof.toolAllowList).toEqual(["read"]);
    expect(restricted).toEqual([["read", "qa_report_sources"]]);
    admission.dispose();
  });

  it("warns when questions are answered but the tool is not allowed", async () => {
    // Interactive questions without the tool in the policy: the model has no
    // way to ask at all, so the operator would wait for a form that can never
    // appear. The chat still opens — this is a configuration warning.
    const { admission, logged } = world({
      live: true,
      questions: "interactive",
      allow: ["read"],
    });
    const proof = await admission.secureSession("token", "session-cold");
    expect(proof.sessionId).toBe("session-cold");
    expect(logged.join("\n")).toContain("question.config-incomplete");
    expect(logged.join("\n")).toContain("ask_user_question");
    expect(logged.join("\n")).toContain("not-allowed");
    admission.dispose();
  });

  it("warns when the tool is allowed but questions are refused", async () => {
    // The reverse mismatch: the model may ask, and every ask is refused. The
    // refusal is actionable, so nothing hangs, but the deployment should know
    // it is paying for a tool the surface will not answer.
    const { admission, logged } = world({
      live: true,
      questions: "unsupported",
      allow: ["read", "ask_user_question"],
    });
    await admission.secureSession("token", "session-cold");
    expect(logged.join("\n")).toContain("question.config-incomplete");
    expect(logged.join("\n")).toContain("unsupported");
    admission.dispose();
  });

  it("deduplicates question warnings until the mismatch changes or clears", async () => {
    const options = {
      live: true,
      questions: "interactive" as "interactive" | "unsupported",
      allow: ["read"],
    };
    const { admission, logged } = world(options);
    const warnings = () =>
      logged.filter((line) => line.includes("question.config-incomplete"));
    await admission.secureSession("token", "session-cold");
    await admission.secureSession("token", "session-cold");
    expect(warnings()).toHaveLength(1);
    options.questions = "unsupported";
    await admission.secureSession("token", "session-cold");
    options.allow.push("ask_user_question");
    await admission.secureSession("token", "session-cold");
    await admission.secureSession("token", "session-cold");
    expect(warnings()).toHaveLength(2);
    expect(warnings()[1]).toContain("unsupported");
    options.questions = "interactive";
    await admission.secureSession("token", "session-cold");
    options.allow.pop();
    await admission.secureSession("token", "session-cold");
    expect(warnings()).toHaveLength(3);
    expect(warnings()[2]).toContain("not-allowed");
    admission.dispose();
  });

  it("stays quiet when the question seam and the tool policy agree", async () => {
    const interactive = world({
      live: true,
      questions: "interactive",
      allow: ["read", "ask_user_question"],
    });
    await interactive.admission.secureSession("token", "session-cold");
    expect(interactive.logged.join("\n")).not.toContain(
      "question.config-incomplete",
    );
    interactive.admission.dispose();

    const refused = world({ live: true, questions: "unsupported" });
    await refused.admission.secureSession("token", "session-cold");
    expect(refused.logged.join("\n")).not.toContain(
      "question.config-incomplete",
    );
    refused.admission.dispose();
  });

  it("pins host-trusted principal-scoped tools without exposing them as config", async () => {
    const { admission, restricted } = world({ live: true });
    const unregister = admission.registerPrincipalScopedTools([
      "bitrix_search_crm",
    ]);
    const proof = await admission.secureSession("token", "session-cold");
    expect(restricted).toEqual([["read", "bitrix_search_crm"]]);
    expect(proof.toolAllowList).toEqual(["read"]);
    unregister();
    admission.dispose();
  });

  it("reports the pinned deployment list as the proof, whatever a role narrows to", async () => {
    // The browser answers this proof against the lockdown config it holds, so
    // the role's own list — which carries the catalog's agent-local diagnostic
    // and drops what the role may not use — must not become the answer.
    const { admission } = world({
      live: true,
      capability: ["read", "qa_tools_selfcheck"],
    });
    const proof = await admission.secureSession("token", "session-cold");
    expect(proof.toolAllowList).toEqual(["read"]);
    admission.dispose();
  });

  it("refuses with agent-unavailable when the resume produces no agent", async () => {
    const { admission, logged, levels } = world({
      fail: 'preset "qa-research" failed to mount: invalid config',
    });
    await expect(
      admission.secureSession("token", "session-cold"),
    ).rejects.toBeInstanceOf(QaAttestationError);
    await admission.secureSession("token", "session-cold").catch((error) => {
      expect((error as QaAttestationError).reason).toBe("agent-unavailable");
    });
    // The composition detail stays Host-side; the browser only gets the class.
    expect(logged.join("\n")).toContain("failed to mount");
    // A chat the deployment cannot stand an agent behind is the operator's
    // problem, so it keeps the ERROR level the journal is watched at.
    expect(levels).toContain("error session.agent-resolve-rejected");
    admission.dispose();
  });

  it("names an identity the subagent routing owns as another conversation's child", async () => {
    // The cold twin of the header refusal: the Host answers `session/agent-busy`
    // for a delegated run whose agent it will not materialize. Reading that as
    // `agent-unavailable` made another conversation's child look like a broken
    // deployment — an ERROR pair per attestation, and a hint blaming a preset
    // nobody had changed.
    const { admission, logged, levels } = world({
      routed: 'session "session-cold" is owned by subagent routing',
    });
    await admission
      .secureSession("token", "session-cold")
      .catch((error: unknown) => {
        expect((error as QaAttestationError).reason).toBe("subagent-session");
        expect((error as Error).message).toBe(
          "a delegated subagent session cannot be attested",
        );
      });
    expect(logged.join("\n")).toContain("session.agent-owned-by-routing");
    expect(levels).toEqual(["warn session.agent-owned-by-routing"]);
    admission.dispose();
  });
});
