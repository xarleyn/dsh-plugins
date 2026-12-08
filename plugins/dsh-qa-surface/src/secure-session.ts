import { qaDelegatedHeader } from "./shared/session-lineage.js";
import type { Agent } from "@deepseek-ai/dsh-agent";
import type { Context } from "@deepseek-ai/cordis";
import { qaAgentScope } from "./agent-scope.js";
import {
  visibleToolDefinition,
  visibleToolDefinitions,
} from "./tool-registry.js";
// The `types` subpath keeps the client ISessions Context merge authoritative;
// the package root merges a conflicting host `sessions` service type.
import { SessionId } from "@deepseek-ai/dsh-session/types";
import { WorkspaceId } from "@deepseek-ai/dsh-workspace";
import {
  QaAttachmentAccess,
  type QaAttachmentRecovery,
} from "./attachment-access.js";
import type { PluginLogger } from "@yadsh/dsh-plugin-log";
import {
  QA_SESSION_CLAIM_WINDOW_MS,
  QaAccountsError,
  type QaSessionFacts,
} from "./accounts/store.js";
import { QaAttestationError } from "./attestation.js";
import type { QaIntegrationPrincipalBindings } from "./integration-principals.js";
import {
  qaCeilingDenial,
  qaToolDenial,
  qaToolPolicyPlan,
} from "./lockdown-policy.js";
import type { QaResolvedSessionPolicy } from "./access/service.js";
import {
  reconcileSessionModelPolicy,
  sessionModelSelection,
} from "./session-model.js";
import {
  deploymentModelPair,
  modelPolicySatisfied,
  resolveModelPolicy,
  type QaSessionModelPolicy,
} from "./access/model-policy.js";
import { installQaSkillPolicy } from "./enforcement/skill-policy.js";
import type { QaAgentToolGrants } from "./enforcement/tool-grants.js";
import { SOURCE_READER_TOOL } from "./search-sources/tool.js";
import type { SourceTurns } from "./search-sources/turns.js";
import { installInheritableMask } from "./enforcement/tool-mask.js";
import { QaToolDiscovery, supportsDiscovery } from "./qa-tools/discovery.js";
import { FIND_TOOLS } from "./qa-tools/find-tools.js";
import { isDelegatedStructuredResult } from "./enforcement/structured-result.js";
import { QA_REPORT_SOURCES_TOOL } from "./provenance/host-store.js";
import { QA_ASK_QUESTION_TOOL } from "./questions.js";
import type { QaLockdownProof, ResolvedQaSurfaceConfig } from "./types.js";
import {
  qaSharedDocumentationAssetsRoot,
  qaUserWorkspaceDenial,
} from "./user-workspace.js";

interface AppliedPolicy {
  readonly effectiveTools: () => ReadonlySet<string>;
  readonly skillPolicy?: Pick<QaResolvedSessionPolicy, "policy" | "skills"> & {
    readonly grants: QaAgentToolGrants;
  };
  readonly fingerprint: string;
  readonly disposeGuard: () => void;
  /** Owns the scoped restriction; disposed to lift the agent's tool mask. */
  readonly disposeTools: () => void;
  readonly disposeSkillPolicy: () => void;
}

interface UserWorkspaceAccess {
  root: string;
  sharedReadOnlyRoots: readonly string[];
}

interface QaDeploymentPins {
  readonly pinnedWorkspace?: { readonly path: string };
  readonly permission?: { readonly sandbox: string; readonly approval: string };
}

/**
 * The accounts half of admission, resolved per call by the entry (accounts
 * may be toggled at runtime). A gate must either accept the token/session
 * pair or throw the coarse `QaAttestationError`; see {@link QaAccounts}.
 */
export interface QaAccountsGate {
  enforceSessionAccess(
    token: string,
    sessionId: string,
    facts?: QaSessionFacts,
  ): { readonly id: string } | undefined;
  userWorkspace(userId: string, registeredWorkspacePath: string): string;
  /**
   * The account an ownership record names, for callers that authenticated by
   * another credential (the integration API's service token). Absent records
   * and a changed owner both resolve to undefined. Only read by that path: the
   * token-shaped entry above remains the browser's only door.
   */
  ownerIdOf(sessionId: string): string | undefined;
}

/**
 * Grace period in which a fresh session may still be pinned to the QA preset
 * (and, in the accounts store, claimed by whoever attests it first). One
 * number on purpose: the adoption rule and the auto-claim rule must describe
 * the same notion of "fresh".
 */
const FRESH_SESSION_BOOTSTRAP_WINDOW_MS = QA_SESSION_CLAIM_WINDOW_MS;

/**
 * The one sentence both discovery paths use for a delegated child identity:
 * the live path reads it off the session header, the cold path off the Host's
 * refusal to resume an agent the routing owns.
 */
const DELEGATED_SESSION_REFUSAL =
  "a delegated subagent session cannot be attested";

/**
 * Compare session cwds the way the host records them: separator- and
 * case-normalized on Windows, so a deployment path written with either
 * separator or case still matches the session header cwd.
 */
function cwdMatches(headerCwd: string | undefined, pinned: string): boolean {
  if (headerCwd === undefined) return false;
  const normalize = (value: string) =>
    value.replaceAll("\\", "/").replace(/\/+$/u, "");
  const left = normalize(headerCwd);
  const right = normalize(pinned);
  return process.platform === "win32"
    ? left.toLowerCase() === right.toLowerCase()
    : left === right;
}

/**
 * Host-side QA policy admission boundary — the only browser-callable operation
 * that turns a session into a locked QA session. It verifies the immutable
 * session composition against the effective deployment config, refuses to
 * adopt a non-QA session with user history, validates the named permission
 * preset, pins the scoped tool restriction plus the monotonic execution guard,
 * and returns a sanitized proof. Every refusal carries only a coarse reason.
 */
export class QaPolicyAdmission {
  private readonly discovery = new Map<Agent, QaToolDiscovery>();
  private readonly researchToolMasks = new Map<Agent, () => void>();
  private readonly discoverySetup = new WeakMap<
    QaToolDiscovery,
    Promise<void>
  >();
  private readonly appliedPolicies = new Map<Agent, AppliedPolicy>();
  /** Host-trusted principal-scoped plugin tools enabled outside static config. */
  private readonly principalScopedTools = new Set<string>();
  /**
   * Sessions the QA surface has attested. The provenance note is written for
   * exactly these, and a delegated child resolves through its root session, so
   * one set answers for the whole chat.
   */
  private readonly attested = new Set<string>();
  private readonly rejected = new Set<string>();
  private readonly questionWarnings = new Map<string, string>();
  private readonly workspaceAccess = new Map<string, UserWorkspaceAccess>();
  private readonly attachmentAccess: QaAttachmentAccess;
  /**
   * Every name reachable anywhere in one QA conversation, keyed by session id.
   *
   * The chat's agent and the agents delegated from it share one entry —
   * children inherit it when their session is created — because the ceiling is
   * a property of the conversation, not of one scope. See
   * {@link qaCeilingDenial} for why a scoped restriction cannot express it.
   */
  private readonly ceilings = new Map<string, ReadonlySet<string>>();
  private readonly disposeWorkspaceGuard: () => void;
  private readonly disposeCeilingGuard: () => void;

  constructor(
    private readonly ctx: Context,
    private readonly config: () => ResolvedQaSurfaceConfig,
    private readonly logger: PluginLogger,
    private readonly accounts?: QaAccountsGate,
    /**
     * Names the QA tool catalog attached to one agent after its activation
     * skill loaded. Read per execution, so a tool becomes callable exactly when
     * it is registered and stops being callable once the agent is disposed.
     */
    private readonly dynamicToolNames: (
      agent: Agent,
    ) => readonly string[] = () => [],
    /** Resolve and freeze the session's subrole policy after its agent exists. */
    private readonly capabilityPolicy?: (
      owner: { readonly id: string } | undefined,
      sessionId: string,
      agent: Agent,
    ) => Promise<QaResolvedSessionPolicy | undefined>,
    /** Scope-local catalog entries may be known before they are activated. */
    private readonly knownDynamicToolNames: () => readonly string[] = () => [],
    /**
     * The session's model policy, which is what the fixed-model lockdown holds
     * the chat to. Without a resolver the deployment pair is the whole of it —
     * the answer a stand that keeps roles elsewhere still gets.
     */
    private readonly modelPolicy?: (sessionId: string) => QaSessionModelPolicy,
    /**
     * The runtime proof that a session was attested by its own account, which is
     * what lets `@yadsh/dsh-qa-integrations` resolve a QA principal for a chat.
     * The browser path fills it at its own remote, where the caller's identity is
     * the token being compared (and an administrator reading a foreign chat is
     * deliberately not a delegation); {@link secureSessionForUser} has no token
     * to compare, so it fills it here, against the ownership record it checked.
     */
    private readonly principals?: QaIntegrationPrincipalBindings,
    attachmentRecovery: QaAttachmentRecovery = {},
    private readonly selectedSources?: Pick<
      SourceTurns,
      "has" | "matchesSkill"
    >,
  ) {
    this.attachmentAccess = new QaAttachmentAccess(
      ctx,
      attachmentRecovery,
      (id) =>
        qaSharedDocumentationAssetsRoot(
          this.config().tools.docsRoot,
          this.workspaceAccess.get(id)?.sharedReadOnlyRoots ?? [],
        ),
    );
    this.disposeWorkspaceGuard = ctx.tools.guard((execution) => {
      const session = execution.agent?.session;
      if (session === undefined) return undefined;
      if (this.rejected.has(String(session.id)))
        return "QA session creation did not complete.";
      const access = this.workspaceAccess.get(String(session.id));
      if (access === undefined) return undefined;
      if (!cwdMatches(session.header.cwd, access.root)) {
        return "QA workspace boundary: session cwd is outside this user's directory.";
      }
      this.attachmentAccess.observe(
        String(session.id),
        session.snapshotEvents?.() ?? [],
      );
      return qaUserWorkspaceDenial(
        execution,
        access.root,
        this.attachmentRoot(),
        {
          ...access,
          attachmentFiles: this.attachmentAccess.files(String(session.id)),
        },
      );
    });
    // The workspace guard above covers the chat's own agents; this one covers
    // every agent of the conversation, delegated children included. They are
    // composed from the preset rather than from the parent agent, so no scoped
    // restriction reaches them and their preset `toolFilter` would otherwise be
    // their whole boundary (see {@link qaCeilingDenial}).
    this.disposeCeilingGuard = ctx.tools.guard((execution) => {
      const session = execution.agent?.session;
      if (session === undefined) return undefined;
      if (
        session.header?.agentPreset === "qa-research" &&
        (backgroundDelegationTool(execution.name) ||
          (execution.name === "domain_expert" &&
            (execution.arguments as { background?: unknown } | undefined)
              ?.background === true))
      )
        return "QA Research delegation must return its result in the current turn.";
      const ceiling = this.ceilings.get(String(session.id));
      if (ceiling === undefined) return undefined;
      if (
        execution.name === SOURCE_READER_TOOL &&
        this.selectedSources?.has(execution.agent)
      )
        return undefined;
      if (
        execution.name === FIND_TOOLS &&
        execution.agent &&
        this.discovery.get(execution.agent)?.ownsFinder(execution.agent)
      )
        return undefined;
      if (isDelegatedStructuredResult(this.ctx, execution)) {
        return undefined;
      }
      return qaCeilingDenial(ceiling, execution.name);
    });
    ctx.on("session/created", (session) => {
      const parent = session.header.parentSession;
      if (parent === undefined) return;
      const access = this.workspaceAccess.get(String(parent));
      if (access !== undefined) {
        this.workspaceAccess.set(String(session.id), access);
        // A delegated child runs the same tools against the same store, so it
        // inherits the grant the way it inherits the fence.
        this.attachmentAccess.inherit(session, String(parent));
      }
      // A child inherits the conversation's ceiling, and a grandchild inherits
      // it through the child, so one lookup answers for any depth.
      const ceiling = this.ceilings.get(String(parent));
      if (ceiling !== undefined) {
        this.ceilings.set(String(session.id), ceiling);
      }
    });
    ctx.on(
      "session/event",
      (session, event) => {
        this.attachmentAccess.observe(String(session.id), [event]);
      },
      { global: true },
    );
    ctx.on("agent/disposed", ({ agent }) => {
      this.stopDiscovery(agent);
      this.researchToolMasks.get(agent)?.();
      this.researchToolMasks.delete(agent);
      this.appliedPolicies.delete(agent);
      this.workspaceAccess.delete(String(agent.session.id));
      this.ceilings.delete(String(agent.session.id));
      this.attachmentAccess.revoke(String(agent.session.id));
    });
  }

  /**
   * Add tools whose own executor resolves the QA principal server-side.
   * Enabling the contributing plugin is the operator decision; model arguments
   * still cannot select an owner. The returned disposer mirrors tool lifetime.
   */
  registerPrincipalScopedTools(names: readonly string[]): () => void {
    const normalized = names.map((name) => name.trim()).filter(Boolean);
    for (const name of normalized) this.principalScopedTools.add(name);
    this.scheduleDiscoveryRefresh();
    return () => {
      for (const name of normalized) this.principalScopedTools.delete(name);
      this.scheduleDiscoveryRefresh();
    };
  }

  /**
   * Validate deployment-owned facts before a Host session is materialized.
   * Agent-scoped facts (preset composition and tools) remain in secureSession,
   * but a missing Workspace or mismatched permission preset must not leave a
   * newly-created, permanently unusable chat behind.
   */
  preflightDeployment(): void {
    this.deploymentPins(this.config());
  }

  /** Keep a failed creation fenced even when its Host teardown cannot finish. */
  rejectSession(sessionId: string): void {
    this.rejected.add(sessionId);
    this.attested.delete(sessionId);
    this.attachmentAccess.revoke(sessionId);
  }

  /** Called only after failed creation confirms resource and ownership cleanup. */
  forgetRejectedSession(sessionId: string): void {
    if (!this.rejected.has(sessionId)) return;
    this.attachmentAccess.revoke(sessionId);
    this.attested.delete(sessionId);
    this.questionWarnings.delete(sessionId);
    this.workspaceAccess.delete(sessionId);
    this.ceilings.delete(sessionId);
    this.rejected.delete(sessionId);
  }

  /**
   * The backend location used to validate exact file capabilities. The root
   * itself grants no read access; only this conversation's Host-admitted
   * user-message references and verified submitted form resources do.
   */
  attachmentRoot(): string | undefined {
    return this.attachmentAccess.root();
  }

  grantAttachmentFile(sessionId: string, file: string): string | undefined {
    return this.attachmentAccess.grantFile(sessionId, file);
  }

  /**
   * The live agent for one session, resuming a Session the Host has not
   * materialized in this process.
   *
   * DSH builds an agent on demand: a session's journal opens straight from
   * persistence (`session/page` reads the durable log), and only Agent-bound
   * operations — a prompt, a model selection, renaming, an upload — resolve or
   * resume one. So a chat from an earlier Host run has a readable transcript
   * and no agent at all, and attestation, which pins the tool policy ON that
   * agent, is the first thing here that needs one. Refusing instead would make
   * every restored chat unopenable until something else in the Host happened
   * to wake it.
   *
   * The resume composes the session's OWN recorded preset — the same
   * composition a stock prompt would produce — so a session composed outside
   * the QA preset still lands on the mismatch refusals below ("composition
   * mismatch"), and the adoption and permission checks stay the gate.
   *
   * Not every answer describes this deployment: the Host also names an identity
   * subagent routing owns, which is a fact about another conversation's child
   * rather than a failure of this chat. The two are refused apart below.
   */
  private async liveAgent(sessionId: string): Promise<Agent> {
    const live = this.ctx.agents.get(SessionId(sessionId));
    if (live !== undefined) return live;
    let code: string | undefined;
    let detail: string;
    try {
      const resolved = await this.ctx.sessionController.resolveAgent(
        SessionId(sessionId),
      );
      if (!("error" in resolved)) return resolved.agent;
      code = resolved.error.code;
      detail = resolved.error.message;
    } catch (error) {
      // The resolution threw before it could classify itself, so there is no
      // Session-domain code to read — only the message the Host wrote.
      detail = error instanceof Error ? error.message : String(error);
    }
    // `session/agent-busy` is the Session domain's stable answer for an identity
    // subagent routing owns, and a session with no live agent reaches it only
    // through its durable `origin` — a delegated run recorded as one. So this is
    // the cold twin of the header check in {@link secureSessionAs}: same fact,
    // same reason and sentence, and a warning in the journal instead of an error.
    if (code === "session/agent-busy") {
      this.logger.warn("session.agent-owned-by-routing", {
        sessionId,
        error: detail,
      });
      throw new QaAttestationError(
        "subagent-session",
        DELEGATED_SESSION_REFUSAL,
      );
    }
    // Either the composition itself failed (a preset that no longer mounts, a
    // log the Host refuses to read) or the identity names no session at all.
    // Both are the same coarse fact for the browser.
    this.logger.error("session.agent-resolve-rejected", {
      sessionId,
      error: detail,
    });
    throw new QaAttestationError(
      "agent-unavailable",
      "the Host keeps this session's transcript but could not resume an agent behind it; the composition detail is in session.agent-resolve-rejected",
    );
  }

  /**
   * The Host-registered facts of one session, for the accounts gate's bounded
   * auto-claim. A session this process has not materialized (a chat of an
   * earlier Host run, reached before its agent exists) yields no facts and
   * keeps the historical unbounded claim.
   */
  private sessionFacts(sessionId: string): QaSessionFacts {
    const registry = (
      this.ctx as {
        sessions?: {
          get(id: SessionId):
            | {
                readonly header: {
                  readonly createdAt?: number;
                  readonly parentSession?: unknown;
                  readonly origin?: unknown;
                  readonly isSeeded?: boolean;
                };
              }
            | undefined;
        };
      }
    ).sessions;
    const header = registry?.get(SessionId(sessionId))?.header;
    if (header === undefined) return {};
    return {
      ...(header.createdAt === undefined
        ? {}
        : { createdAt: header.createdAt }),
      ...(qaDelegatedHeader(header) ? { hasParent: true } : {}),
    };
  }

  /**
   * Account identity and ownership are checked before any policy work: an
   * invalid token must not learn whether a session exists or how the
   * deployment composes. Independent of lockdown — a deployment may gate
   * users without pinning the policy, and the gate itself no-ops while
   * accounts are disabled.
   */
  private accessOwner(
    token: string,
    sessionId: string,
  ): { readonly id: string } | undefined {
    if (this.accounts === undefined) return undefined;
    try {
      return this.accounts.enforceSessionAccess(
        token,
        sessionId,
        this.sessionFacts(sessionId),
      );
    } catch (error) {
      if (error instanceof QaAccountsError) {
        throw new QaAttestationError(
          error.reason === "session-owned-elsewhere"
            ? "session-owned-elsewhere"
            : "auth-required",
          error.message,
        );
      }
      throw error;
    }
  }

  async secureSession(
    token: string,
    sessionId: string,
  ): Promise<QaLockdownProof> {
    return this.secureSessionAs((id) => this.accessOwner(token, id), sessionId);
  }

  /**
   * The same admission for a caller whose account was already authenticated by
   * another credential — the integration API, which has a service token and no
   * browser session.
   *
   * Everything after identity is shared with {@link secureSession}: the
   * policy pins, the tool allow-list, the QA tool attachment and the
   * attestation record are one code path, because a second copy of admission
   * would be a second place for a QA chat to be admitted without them.
   *
   * @param userId - the account the credential resolved to.
   * @param sessionId - the session to attest.
   * @returns the sanitized proof, as the browser path receives it.
   */
  async secureSessionForUser(
    userId: string,
    sessionId: string,
  ): Promise<QaLockdownProof> {
    try {
      const proof = await this.secureSessionAs(
        (id) => this.ownerById(userId, id),
        sessionId,
      );
      // `ownerById` refused every account but this one, so caller and owner are
      // the same fact by the time the admission succeeded — which is exactly the
      // proof the integration tools are gated on. A chat this call could not
      // attest keeps no principal: the refusal below clears whatever an earlier
      // question of this session had bound.
      if (this.accounts !== undefined) {
        this.principals?.attest(sessionId, userId, userId);
      }
      return proof;
    } catch (error) {
      this.principals?.attest(sessionId, undefined, undefined);
      throw error;
    }
  }

  /**
   * The account behind one session, taken from the ownership record rather
   * than from a token. The record is the same authority the token path reads:
   * a chat belongs to exactly one account, and a service token may only ever
   * reach the chats of its own.
   */
  private ownerById(
    userId: string,
    sessionId: string,
  ): { readonly id: string } | undefined {
    if (this.accounts === undefined) return undefined;
    const ownerId = this.accounts.ownerIdOf(sessionId);
    if (ownerId !== userId) {
      throw new QaAttestationError(
        "session-owned-elsewhere",
        "this session is not owned by the authenticated account",
      );
    }
    return { id: ownerId };
  }

  private async secureSessionAs(
    resolveOwner: (sessionId: string) => { readonly id: string } | undefined,
    sessionId: string,
  ): Promise<QaLockdownProof> {
    if (this.rejected.has(sessionId))
      throw new QaAttestationError(
        "attestation-failed",
        "QA session creation did not complete",
      );
    const config = this.config();
    const lockdown = config.lockdown;
    let sessionOwner = resolveOwner(sessionId);
    const agent = await this.liveAgent(sessionId);
    // A delegated subagent session is an implementation detail of one answer
    // of its parent chat: it has no QA owner, and its sources reach the
    // parent through the provenance inheritance flow. Attesting it from the
    // browser would pin a capability policy onto a conversation nobody can
    // open, name or review, so it is refused whatever the lockdown state is.
    if (qaDelegatedHeader(agent.session.header)) {
      this.logger.warn("lockdown.subagent-attestation-refused", { sessionId });
      throw new QaAttestationError(
        "subagent-session",
        DELEGATED_SESSION_REFUSAL,
      );
    }
    if (this.accounts !== undefined) {
      // The first check ran before the session was materialized, when its
      // header could still be unknown — a delegated child from a previous
      // run is then indistinguishable from a fresh chat, and the store had
      // to leave the ownership claim deferred. Re-run it now that the
      // header is known, so ownership is recorded only for a session that
      // survived the refusal above.
      sessionOwner = resolveOwner(sessionId);
    }
    const pins = this.deploymentPins(config);
    this.restrictResearchDelegation(agent);
    if (!lockdown.enabled) {
      this.stopDiscovery(agent);
      this.attested.add(sessionId);
      return {
        sessionId,
        enabled: false,
        agentPresetMatches: true,
        workspaceMatches: true,
        modelMatches: true,
        sandboxModeMatches: false,
        approvalIsNever: false,
        permissionPreset: "",
        toolPolicyLoaded: false,
        toolAllowList: [],
      };
    }

    const expectedWorkspace = config.session.workspaceId;
    const pinnedWorkspace = pins.pinnedWorkspace;
    let expectedUserRoot: string | undefined;
    if (config.accounts.perUserWorkspace) {
      if (sessionOwner === undefined || pinnedWorkspace === undefined) {
        throw new QaAttestationError(
          "workspace-unavailable",
          "per-user workspace identity is unavailable",
        );
      }
      try {
        expectedUserRoot = this.accounts?.userWorkspace(
          sessionOwner.id,
          pinnedWorkspace.path,
        );
      } catch (error) {
        throw new QaAttestationError(
          "workspace-unavailable",
          error instanceof Error ? error.message : String(error),
        );
      }
    }

    const expectedPreset = config.session.agentPreset;
    const agentPresetMatches =
      !lockdown.enforceFixedAgentPreset ||
      expectedPreset === null ||
      this.ctx.agentPresets.composedPreset(agent.ctx) === expectedPreset;

    const workspaceMatches =
      !lockdown.enforceFixedWorkspace ||
      (expectedWorkspace === null && config.session.cwd === null) ||
      (expectedUserRoot !== undefined &&
        cwdMatches(agent.session.header.cwd, expectedUserRoot)) ||
      (!config.accounts.perUserWorkspace &&
        pinnedWorkspace !== undefined &&
        cwdMatches(agent.session.header.cwd, pinnedWorkspace.path)) ||
      (expectedWorkspace === null &&
        config.session.cwd !== null &&
        cwdMatches(agent.session.header.cwd, config.session.cwd));

    const options = sessionModelSelection(agent);
    // The pair this chat belongs to is its own policy's, not the deployment's:
    // a role served by another model is admitted on that model, while the
    // switch still refuses a chat that moved outside its policy.
    const modelPolicy =
      this.modelPolicy?.(sessionId) ??
      resolveModelPolicy(
        { deployment: deploymentModelPair(config.session) },
        config.session.modelReplacements,
      );
    if (!agentPresetMatches || !workspaceMatches) {
      const modelMatches =
        !lockdown.enforceFixedModel ||
        modelPolicySatisfied(modelPolicy, options);
      throw new QaAttestationError(
        "composition-mismatch",
        `composition mismatch: agent=${agentPresetMatches} workspace=${workspaceMatches} model=${modelMatches}`,
      );
    }

    const permission = pins.permission!;

    const currentPermission = this.ctx.permissionPresets.current(agent.session);
    // History check over the model-visible surface: `user/message` is a
    // surface event, so any adopted conversation shows up here regardless of
    // window pagination.
    const hasUserHistory = agent.session.surface.nodes.some(
      (seq) => agent.session.eventAt(seq)?.type === "user/message",
    );
    if (
      currentPermission !== lockdown.permissionPreset &&
      (hasUserHistory ||
        Date.now() - agent.session.header.createdAt >
          FRESH_SESSION_BOOTSTRAP_WINDOW_MS)
    ) {
      throw new QaAttestationError(
        "adoption-refused",
        "existing non-QA session cannot be adopted",
      );
    }

    // Explicit model retirements apply even when QA allows chat-local selection.
    const migrated =
      config.session.modelReplacements.length > 0 &&
      (await reconcileSessionModelPolicy(
        this.ctx,
        SessionId(sessionId),
        modelPolicy,
        {
          status: agent.status,
          options,
          model: agent.model,
          runMaintenance: agent.runMaintenance?.bind(agent),
        },
        config.session.modelReplacements,
        this.logger,
      ));
    const modelMatches =
      !lockdown.enforceFixedModel ||
      modelPolicySatisfied(
        modelPolicy,
        migrated ? sessionModelSelection(agent) : options,
      );
    if (!modelMatches)
      throw new QaAttestationError(
        "composition-mismatch",
        "composition mismatch: agent=true workspace=true model=false",
      );

    // Resolve and persist a role snapshot only after every Host-owned
    // composition and adoption check passed. A browser cannot make a
    // foreign/non-QA agent leave behind a trusted capability record by merely
    // asking to attest it.
    const capability = await this.capabilityPolicy?.(
      sessionOwner,
      sessionId,
      agent,
    );

    const basePolicyAllow =
      capability?.policy.tools ?? lockdown.toolPolicy.allow;
    // One mount test for the whole policy: a name that is neither visible to
    // this agent nor declared by the QA catalog is refused below, so nothing
    // may be added to the list without passing it.
    const isMounted = (toolName: string): boolean =>
      visibleToolDefinition(this.ctx.tools, toolName, qaAgentScope(agent)) !==
        undefined || this.knownDynamicToolNames().includes(toolName);
    // The provenance reporter is this plugin's own tool, mounted only while the
    // deployment runs the sources fallback. Naming it in a deployment that does
    // not mount it would refuse every chat instead of degrading that fallback,
    // so the append is gated on the mount test like every configured name.
    const reportToolMissing =
      config.sources.enabled &&
      config.sources.subagents.enableReportToolFallback &&
      !basePolicyAllow.includes(QA_REPORT_SOURCES_TOOL) &&
      !isMounted(QA_REPORT_SOURCES_TOOL);
    if (reportToolMissing) {
      this.logger.warn("sources.report-tool-unmounted", {
        sessionId,
        tool: QA_REPORT_SOURCES_TOOL,
      });
    }
    const configuredPolicyAllow =
      config.sources.enabled &&
      config.sources.subagents.enableReportToolFallback &&
      !reportToolMissing &&
      !basePolicyAllow.includes(QA_REPORT_SOURCES_TOOL)
        ? [...basePolicyAllow, QA_REPORT_SOURCES_TOOL]
        : basePolicyAllow;
    // Principal-bound integrations were historically appended to the global
    // allow-list. Once capability policies are active they must be selected by
    // the role like every other tool; their own principal checks remain a
    // second, independent boundary.
    const policyAllow = [
      ...new Set([
        ...configuredPolicyAllow,
        ...(capability === undefined ? this.principalScopedTools : []),
      ]),
    ].filter(
      (name) =>
        agent.session.header.agentPreset !== "qa-research" ||
        !backgroundDelegationTool(name),
    );
    const plan = () => qaToolPolicyPlan(policyAllow, isMounted);
    const policy = this.discovery.get(agent)?.unmasked(plan) ?? plan();
    if (policy.unknown.length > 0) {
      throw new QaAttestationError(
        "unknown-tools",
        `unknown QA tool(s): ${policy.unknown.join(", ")}`,
      );
    }
    // Questions are answered in the QA view only while the deployment asks for
    // them, and only for a tool the attested session may actually call. Each
    // half can be satisfied while the other is not — the model then has a way
    // to ask that nobody answers, or a form nothing can raise — and neither is
    // fatal, because the seam refuses the ask with a reason the model can act
    // on. The mismatch is a warning on the operator's log rather than a
    // refusal of the chat.
    const questionsInteractive = config.interaction.questions === "interactive";
    const questionToolAllowed = policy.allow.includes(QA_ASK_QUESTION_TOOL);
    const questionWarning = questionsInteractive
      ? questionToolAllowed
        ? null
        : "not-allowed"
      : questionToolAllowed
        ? "unsupported"
        : null;
    if (questionWarning === null) {
      this.questionWarnings.delete(sessionId);
    } else if (this.questionWarnings.get(sessionId) !== questionWarning) {
      this.questionWarnings.set(sessionId, questionWarning);
      this.logger.warn("question.config-incomplete", {
        sessionId,
        tool: QA_ASK_QUESTION_TOOL,
        reason: questionWarning,
      });
    }
    const fingerprint = JSON.stringify([
      policy.allow,
      capability?.policy.skills ?? [],
      capability?.policy.grantableTools ?? [],
      // The account's own skills are the one part of the user list that moves
      // while a chat stays open, and the installed gesture must not lag the
      // palette that already offers them.
      [...(capability?.policy.userSkills ?? [])].sort(),
    ]);
    const prior = this.appliedPolicies.get(agent);
    if (prior?.fingerprint !== fingerprint) {
      const allowed = new Set(policy.allow);
      // A capability policy owns the scoped restriction, because activating a
      // skill has to widen it later. The account-free path keeps the static
      // mask it has always used.
      const grants = capability?.createGrants();
      let disposeTools: () => void = () => undefined;
      let disposeGuard: () => void = () => undefined;
      let disposeSkillPolicy: () => void = () => undefined;
      try {
        disposeTools =
          grants === undefined
            ? this.maskAgentTools(agent, policy.allow, sessionId)
            : () => grants.dispose();
        disposeGuard = agent.ctx.tools.guard((execution) => {
          const subject = execution.agent;
          if (
            execution.name === FIND_TOOLS &&
            this.discovery.get(agent)?.ownsFinder(subject)
          )
            return undefined;
          if (
            execution.name === SOURCE_READER_TOOL &&
            this.selectedSources?.has(subject)
          )
            return undefined;
          // A catalogue tool rides on the agent itself and the mask cannot name
          // it. Account-free deployments keep admitting their active catalogue;
          // a role-bound chat must still carry the tool in its base or activated
          // grant, otherwise attachment would silently widen the role.
          return qaToolDenial(
            grants?.effectiveTools() ?? allowed,
            execution.name,
            capability === undefined && subject !== undefined
              ? this.dynamicToolNames(subject)
              : [],
          );
        });
        // The conversation's ceiling, which also bounds the agents delegated
        // from this chat. A subrole reaches its own tools and the ones a skill
        // may grant it — never further — so an expert that names a tool in its
        // preset filter still cannot hold what the role cannot grant. The
        // session's own policy list rides along for the names the admission
        // appends to it (the provenance reporter), which a role does not list.
        //
        // Account-free chats retain their catalogue reach. A role-bound
        // conversation is bounded by the snapshotted base and grantable sets;
        // including the whole catalogue here would make role omission useless.
        this.ceilings.set(
          sessionId,
          new Set([
            ...policy.allow,
            ...(capability === undefined
              ? [...this.principalScopedTools, ...this.knownDynamicToolNames()]
              : [
                  ...capability.policy.tools,
                  ...capability.policy.grantableTools,
                ]),
          ]),
        );
        // What the administrator configured cannot change for this session, but
        // the account's own skills can, and a restarted Host materializes a new
        // Agent and therefore a fresh scoped loader.
        prior?.disposeSkillPolicy();
        if (capability !== undefined && grants !== undefined) {
          disposeSkillPolicy = installQaSkillPolicy({
            agent,
            policy: capability.policy,
            discovered: capability.skills,
            grants,
            selectedSourceSkill: (name, messages) =>
              this.selectedSources?.matchesSkill(agent, name, messages) ===
              true,
            onGrant: (names) => {
              try {
                this.discovery.get(agent)?.refresh(names);
              } catch {
                this.discoveryFallback(agent);
              }
            },
            logger: this.logger,
            preview: capability.adminPreview,
          });
        }
        this.appliedPolicies.set(agent, {
          effectiveTools: () => grants?.effectiveTools() ?? allowed,
          ...(capability === undefined || grants === undefined
            ? {}
            : {
                skillPolicy: {
                  policy: capability.policy,
                  skills: capability.skills,
                  grants,
                },
              }),
          fingerprint,
          disposeGuard,
          disposeTools,
          disposeSkillPolicy,
        });
        prior?.disposeTools();
        prior?.disposeGuard();
      } catch (error) {
        disposeSkillPolicy();
        disposeTools();
        disposeGuard();
        throw error;
      }
    }

    this.ctx.permissionPresets.set(agent.session, lockdown.permissionPreset);
    const effectivePermission = this.ctx.permissionPresets.current(
      agent.session,
    );
    const sandboxModeMatches = permission.sandbox === lockdown.sandboxMode;
    const approvalIsNever = permission.approval === "never";
    if (
      effectivePermission !== lockdown.permissionPreset ||
      !sandboxModeMatches ||
      !approvalIsNever
    ) {
      throw new QaAttestationError(
        "attestation-failed",
        "permission attestation failed",
      );
    }
    if (expectedUserRoot !== undefined) {
      const currentAccess = this.workspaceAccess.get(sessionId);
      if (currentAccess === undefined) {
        this.workspaceAccess.set(sessionId, {
          root: expectedUserRoot,
          sharedReadOnlyRoots: lockdown.sharedReadOnlyRoots,
        });
      } else {
        // Children share this object, so a re-attestation also revokes stale
        // roots from already-running subagent sessions.
        currentAccess.root = expectedUserRoot;
        currentAccess.sharedReadOnlyRoots = lockdown.sharedReadOnlyRoots;
      }
      await this.attachmentAccess.admit(agent.session);
    } else {
      this.workspaceAccess.delete(sessionId);
      this.attachmentAccess.revoke(sessionId);
    }

    this.attested.add(sessionId);
    await this.syncDiscovery(
      agent,
      config,
      hasUserHistory,
      capability?.adminPreview === true,
    );
    this.logger.debug("lockdown.attested", {
      sessionId,
      permissionPreset: lockdown.permissionPreset,
      toolAllowList: policy.allow,
    });
    return {
      sessionId,
      enabled: true,
      agentPresetMatches,
      workspaceMatches,
      modelMatches,
      sandboxModeMatches,
      approvalIsNever,
      permissionPreset: lockdown.permissionPreset,
      toolPolicyLoaded: true,
      // The deployment's pinned list, not this session's effective one: the
      // browser answers this proof against the lockdown config it holds, and a
      // subrole narrows that list — or the plugin adds its own internals to it —
      // without changing the config either side treats as the contract.
      toolAllowList: lockdown.toolPolicy.allow,
    };
  }

  /**
   * Mask one agent down to the policy's tool names, for the account-free path
   * (a capability policy installs its own mask through its grants).
   *
   * The mask admits what the scope inherits — the global layer and the ancestor
   * layers, which is where a preset's own tool rows live — and skips the names
   * the QA catalog registers on the agent, since a restriction cannot name
   * those. A name that is neither, or that the registry refuses for any other
   * reason, is left out of the mask and reported instead of failing the chat:
   * the guard below still denies it, so the effective set is unchanged.
   */
  private maskAgentTools(
    agent: Agent,
    allow: readonly string[],
    sessionId: string,
  ): () => void {
    const mask = installInheritableMask(
      agent.ctx.tools,
      allow,
      new Set(this.knownDynamicToolNames()),
    );
    if (mask.refused.length > 0) {
      this.logger.warn("lockdown.tool-mask-incomplete", {
        sessionId,
        dropped: mask.refused,
      });
    }
    return mask.dispose;
  }

  /** Resolve the deployment facts shared by creation and full attestation. */
  private deploymentPins(config: ResolvedQaSurfaceConfig): QaDeploymentPins {
    if (!config.lockdown.enabled) return {};

    const expectedWorkspace = config.session.workspaceId;
    const pinnedWorkspace =
      expectedWorkspace === null
        ? undefined
        : this.ctx.workspaceRegistry.get(WorkspaceId(expectedWorkspace));
    if (expectedWorkspace !== null && pinnedWorkspace === undefined) {
      throw new QaAttestationError(
        "workspace-unavailable",
        `workspace ${expectedWorkspace} is not registered`,
      );
    }

    let permission: QaDeploymentPins["permission"];
    try {
      permission = this.ctx.permissionPresets.resolve(
        config.lockdown.permissionPreset,
      );
    } catch (error) {
      throw new QaAttestationError(
        "permission-preset",
        `permission preset ${config.lockdown.permissionPreset} is unavailable: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (
      permission.sandbox !== config.lockdown.sandboxMode ||
      permission.approval !== config.lockdown.approvalPolicy
    ) {
      throw new QaAttestationError(
        "permission-preset",
        `permission preset ${config.lockdown.permissionPreset} does not resolve to ${config.lockdown.sandboxMode}/${config.lockdown.approvalPolicy}`,
      );
    }
    return pinnedWorkspace === undefined
      ? { permission }
      : { pinnedWorkspace, permission };
  }

  /**
   * Whether one session went through this boundary. The provenance note is
   * written only for attested sessions, which is what keeps a deployment's
   * source rules out of unrelated chats served by the same process.
   */
  knowsSession(sessionId: string): boolean {
    return this.attested.has(sessionId);
  }

  private stopDiscovery(agent: Agent): void {
    this.discovery.get(agent)?.dispose();
    this.discovery.delete(agent);
  }

  private restrictResearchDelegation(agent: Agent): void {
    if (
      agent.session.header.agentPreset !== "qa-research" ||
      this.researchToolMasks.has(agent)
    )
      return;
    let activeNames = new Set<string>();
    let disposeMask: (() => void) | undefined;
    const refresh = () => {
      // The scoped registry omits names that this mask already hides.
      // Keep those names denied if a tool is removed and later registered again.
      const names = new Set(activeNames);
      for (const tool of visibleToolDefinitions(
        agent.ctx.tools,
        qaAgentScope(agent),
      )) {
        if (backgroundDelegationTool(tool.name)) names.add(tool.name);
      }
      if (names.size === activeNames.size) return;
      const previousNames = activeNames;
      const previous = disposeMask;
      // Installing and lifting a restriction also emits tools/change.
      activeNames = names;
      try {
        disposeMask = agent.ctx.tools.restrict({ deny: [...names].sort() });
      } catch (error) {
        activeNames = previousNames;
        throw error;
      }
      previous?.();
    };
    const disposePrompt = agent.ctx.on(
      "system-prompt/assemble",
      async (_assembly, _context, next) => {
        const current = await next();
        return {
          ...current,
          sections: current.sections.filter(
            ({ name }) =>
              name !== "tool:jobs" &&
              !(
                name.startsWith("tool:") &&
                backgroundDelegationTool(name.slice(5))
              ),
          ),
        };
      },
    );
    refresh();
    const disposeRefresh = agent.ctx.on("tools/change", refresh);
    this.researchToolMasks.set(agent, () => {
      disposeRefresh();
      disposePrompt();
      disposeMask?.();
    });
  }

  toolAllowedForAgent(agent: Agent, name: string): boolean | undefined {
    return this.appliedPolicies.get(agent)?.effectiveTools().has(name);
  }

  reviewToolAllowed(parent: Agent, name: string): boolean {
    return this.ceilings.get(String(parent.session.id))?.has(name) === true;
  }

  installReviewSkills(
    parent: Agent,
    reviewer: Agent,
    tools: readonly string[],
  ): void {
    if (!tools.includes("skill")) return;
    const source = this.appliedPolicies.get(parent)?.skillPolicy;
    if (source === undefined || !this.reviewToolAllowed(parent, "skill")) {
      reviewer.ctx.tools.guard(({ name }) =>
        name === "skill"
          ? "The source chat has no QA skill policy."
          : undefined,
      );
      return;
    }
    const baseTools = tools.filter((name) =>
      this.reviewToolAllowed(parent, name),
    );
    const grants = source.grants.forReviewer(reviewer, baseTools);
    reviewer.ctx.effect(() => {
      const dispose = installQaSkillPolicy({
        agent: reviewer,
        policy: {
          ...source.policy,
          tools: baseTools,
          grantableTools: [],
          userSkills: [],
        },
        discovered: source.skills,
        grants,
        logger: this.logger,
      });
      return () => {
        dispose();
        grants.dispose();
      };
    });
  }

  /** Disabling search lifts only its additional restrictions. Never restart an
   * in-flight operation or change the chat's capability/permission policy. */
  refreshDiscoveryMode(): void {
    const config = this.config();
    for (const [agent, state] of this.discovery)
      if (!config.lockdown.enabled || state.mode !== config.tools.discoveryMode)
        this.stopDiscovery(agent);
  }

  private scheduleDiscoveryRefresh(): void {
    if (!this.discovery.size) return;
    // The integration owner registers names and definitions in one synchronous batch.
    queueMicrotask(() => {
      for (const [agent, state] of this.discovery) {
        try {
          state.refresh();
        } catch {
          this.discoveryFallback(agent);
        }
      }
    });
  }

  private discoveryFallback(agent: Agent): void {
    this.stopDiscovery(agent);
    this.logger.warn("tool-discovery.unavailable", {
      fallback: "original-tools",
    });
  }

  private async syncDiscovery(
    agent: Agent,
    config: ResolvedQaSurfaceConfig,
    hasHistory: boolean,
    preview: boolean,
  ) {
    const mode = config.tools.discoveryMode;
    const existing = this.discovery.get(agent);
    if (existing && existing.mode !== mode) this.stopDiscovery(agent);
    if (mode === "off" || preview || agent.session.header.isSeeded) {
      if (this.discovery.has(agent)) this.stopDiscovery(agent);
      return;
    }
    try {
      if (this.discovery.has(agent)) {
        const state = this.discovery.get(agent)!;
        const pending = this.discoverySetup.get(state);
        if (pending) await pending;
        else state.refresh();
        return;
      }
      const previous = agent.session.requestHeader()?.tools ?? [];
      const resume = previous.some((t) => t.name === FIND_TOOLS);
      if ((hasHistory || previous.length > 0) && !resume) return;
      if (
        visibleToolDefinition(agent.ctx.tools, FIND_TOOLS) ||
        visibleToolDefinition(agent.ctx.tools, FIND_TOOLS, qaAgentScope(agent))
      )
        return;
      const state = new QaToolDiscovery(
        agent,
        mode,
        this.principalScopedTools,
        () => this.appliedPolicies.get(agent)!.effectiveTools(),
        this.logger,
        resume ? previous.map((t) => t.name) : [],
      );
      this.discovery.set(agent, state);
      // Verify the executor actually advertises the finder before hiding any
      // operations. A custom or program-only presentation can ignore it.
      const pending = supportsDiscovery(agent, this.principalScopedTools, mode)
        .then((supported) => {
          if (this.discovery.get(agent) !== state) return;
          if (
            !supported ||
            !this.attested.has(String(agent.session.id)) ||
            !this.appliedPolicies.has(agent) ||
            this.config().tools.discoveryMode !== mode
          ) {
            this.stopDiscovery(agent);
          } else state.start();
        })
        .catch(() => {
          if (this.discovery.get(agent) === state)
            this.discoveryFallback(agent);
        });
      this.discoverySetup.set(state, pending);
      try {
        await pending;
      } finally {
        this.discoverySetup.delete(state);
      }
    } catch (error) {
      this.discoveryFallback(agent);
      this.logger.debug("tool-discovery.setup-error", {
        reason: error instanceof Error ? error.message : "unknown",
      });
    }
  }

  /** Detach every pinned tool policy; wired as a disposal effect by the entry. */
  dispose(): void {
    for (const agent of this.discovery.keys()) this.stopDiscovery(agent);
    for (const dispose of this.researchToolMasks.values()) dispose();
    this.researchToolMasks.clear();
    for (const policy of this.appliedPolicies.values()) {
      policy.disposeSkillPolicy();
      policy.disposeTools();
      policy.disposeGuard();
    }
    this.appliedPolicies.clear();
    this.attested.clear();
    this.rejected.clear();
    this.questionWarnings.clear();
    this.workspaceAccess.clear();
    this.attachmentAccess.dispose();
    this.ceilings.clear();
    this.principalScopedTools.clear();
    this.disposeWorkspaceGuard();
    this.disposeCeilingGuard();
  }
}

const BACKGROUND_AGENT_TOOLS = new Set([
  "subagent",
  "subagent_fork",
  "qa_subagent",
  "qa_list_subagent_models",
  "research_corporate",
  "research_kb",
  "research_code",
  "start_agent",
  "spawn_agent",
  "wait_agent",
  "send_message",
  "interrupt_agent",
  "list_agents",
]);

function backgroundDelegationTool(name: string): boolean {
  return BACKGROUND_AGENT_TOOLS.has(name) || name.startsWith("job_");
}
