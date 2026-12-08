import type { Context } from "@deepseek-ai/cordis";
import type { Agent } from "@deepseek-ai/dsh-agent";
// Type anchor only: the loader owns the `loader/volatile-update` event this
// plugin listens to, and ships no runtime value this entry would import.
import type {} from "@deepseek-ai/cordis-plugin-loader";
import type {} from "@deepseek-ai/dsh-storage-domain";
import { Remote, TypertRemoteService } from "@deepseek-ai/dsh-typert-protocol";
import type { ToolDefinition } from "@deepseek-ai/dsh-tools";
import {
  createHostLoggerSink,
  getPluginLogger,
  type PluginLogger,
} from "@yadsh/dsh-plugin-log";
import {
  ConfigSchema,
  resolveConfig,
  snapshotConfig,
  type Config as PluginConfig,
  type LiveConfig,
  type ResolvedConfig,
} from "./config.js";
import {
  CatalogStores,
  agentsFaceOf,
  catalogTools,
  delegationVerdictFrom,
  deferredMemoryTable,
  memoryNamespacesOf,
  domainListings,
  domainSummaries,
  expertProfile,
  expertToolDefinitions,
  memoryProviderOf,
  subagentsFaceOf,
  syncToolAvailability,
  testParentOf,
  testRunInput,
  type StorageHandles,
} from "./catalog.js";
import { AuditRing } from "./host/audit.js";
import {
  ExecutionAuditArchive,
  auditQueryRefused,
} from "./host/audit-archive.js";
import { DomainExpertsError } from "./host/errors.js";
import {
  RunTracker,
  runExpert,
  type ExecutionDependencies,
  type ExpertRunInput,
} from "./host/execution.js";
import { createMemoryAdmin, type MemoryAdmin } from "./host/memory/admin.js";
import { approveExpertModelSwitch } from "./host/model.js";
import { createBuiltinMemoryProvider } from "./host/memory/builtin.js";
import {
  MemoryProviderRegistry,
  type DomainMemoryProvider,
} from "./host/memory/registry.js";
import type { SqliteMemoryProvider } from "./host/memory/sqlite.js";
import { parallelBudgetOf } from "./host/policy.js";
import { callerDomainOf } from "./host/caller.js";
import { startRestrictedExpert } from "./host/tool-policy.js";
import { PrincipalIdentities } from "./host/qa-principal.js";
import type { ResolverDependencies } from "./host/resolver.js";
import { createFilesystemProvider } from "./host/scopes/filesystem.js";
import { ScopeProviderRegistry } from "./host/scopes/registry.js";
import { domainExpertsSpec } from "./host/storage.js";
import type { ToolDependencies } from "./host/tools/shared.js";
import { createDomainExpertTool } from "./host/tools/domain-expert.js";
import { WorkerRegistry } from "./host/workers/registry.js";
import {
  accepted,
  catalogRefused,
  clearDomainMemory,
  domainDeleteRefusal,
  domainDraft,
  domainGetRefusal,
  domainListRefusal,
  domainWriteRefusal,
  draftInspection,
  draftInspectionRefusal,
  expertRunRefusal,
  guarded,
  inspectDomainMemory,
  missingTestParent,
  scopeRefusal,
  type MemoryAccess,
} from "./validate.js";
import type {
  AuditListResult,
  CatalogApplyResult,
  CatalogExportResult,
  CatalogImportMode,
  CatalogPreviewResult,
  CatalogResult,
  DomainDefinition,
  DomainDeleteResult,
  DomainExpertResult,
  DomainGetResult,
  DomainListResult,
  DomainWriteResult,
  DraftInspectionResult,
  ExecutionAuditQuery,
  ExecutionAuditResult,
  ExpertRunResult,
  MemoryClearResult,
  MemoryInspectResult,
  ResolvedScopeResult,
  ScopeProviderFormEdit,
} from "./types.js";

export const name = "domain-experts";
export const inject = ["tools", "agents", "subagents", "storageDomain"];
export const Config = ConfigSchema;

declare module "@deepseek-ai/cordis" {
  interface Context {
    domainExperts: DomainExpertsService;
  }
}

/**
 * Domain experts: a host-plane service, three agent tools and a management UI.
 *
 * The service owns nothing the runtime already owns. Expert children are
 * ordinary DSH subagents started through `ctx.subagents`; the plugin only
 * composes the request (policy, task, depth cap) and reports what it could
 * and could not enforce.
 *
 * What it serves — the store, the tools and the projections of the expert
 * catalog — is `catalog.ts`; the verdicts on one of its entries are
 * `validate.ts`. This file is the wiring: the service, its registries, the
 * live configuration it answers to and the Remote contract the client calls.
 */
export class DomainExpertsService extends TypertRemoteService {
  readonly supportsReviewToolPolicy: boolean = true;
  static inject = inject;
  static Config = ConfigSchema;

  private readonly logger: PluginLogger;
  private readonly entry: PluginConfig | LiveConfig;
  private readonly scopeProviders = new ScopeProviderRegistry();
  private readonly memoryProviders = new MemoryProviderRegistry();
  private readonly workers = new WorkerRegistry();
  private readonly audits: AuditRing;
  private readonly executionAudit: ExecutionAuditArchive;
  private readonly tracker = new RunTracker();
  private readonly tools: Map<string, ToolDefinition>;
  private readonly foregroundTool: ToolDefinition;
  private readonly foregroundDisposers = new Map<Agent, () => void>();
  private toolDisposers: (() => void)[] = [];
  private readonly stores: CatalogStores;
  private readonly memoryTable = deferredMemoryTable(() =>
    this.stores.requireMemoryTable(),
  );
  /** The backend the deployment moved its memory out of the unit to, if any. */
  private readonly sqliteMemory: SqliteMemoryProvider | undefined;
  private toolAvailability = false;
  /** Whose memory a call reaches: the account of its session, or none. */
  private readonly principals: PrincipalIdentities;
  /**
   * Operator-facing memory maintenance (design §15).
   *
   * Not a `@Remote` on purpose: this writes into the store that feeds every
   * expert's prompt, so it is reached from another plugin's host-plane service,
   * behind that plugin's own permission check. Its dependencies resolve through
   * `this` on each call, so a deployment that switches provider or adds a domain
   * is answered from the new state rather than a snapshot of the first one.
   */
  readonly memoryAdmin: MemoryAdmin;

  constructor(ctx: Context, entry: PluginConfig | LiveConfig = {}) {
    super(ctx, "domainExperts", { namespace: "domainExperts" });
    this.entry = entry;
    this.logger = getPluginLogger({
      pluginId: `dsh-${name}`,
      consoleSink: createHostLoggerSink(ctx.logger),
    });
    const resolved = this.config();
    this.audits = new AuditRing(resolved.auditLimit);
    this.executionAudit = new ExecutionAuditArchive(
      resolved.executionAuditDbPath,
      resolved.executionAuditEnabled,
      this.logger,
    );

    // Built-in providers arrive with the plugin; a third party adds its own
    // through the public registration methods below. The memory provider is
    // registered here rather than at open time so that its availability is a
    // plugin-lifetime fact and the catalog cannot change under a running UI —
    // only its backing table waits for storage.
    this.scopeProviders.register(createFilesystemProvider());
    this.memoryProviders.register(
      createBuiltinMemoryProvider(this.memoryTable, () => Date.now()),
    );
    this.sqliteMemory = memoryProviderOf(resolved, this.logger);
    if (this.sqliteMemory !== undefined) {
      this.memoryProviders.register(this.sqliteMemory);
    }
    this.stores = new CatalogStores({
      openUnit: () => ctx.storageDomain.open(domainExpertsSpec),
      logger: this.logger,
      sqlite: this.sqliteMemory,
    });
    this.memoryAdmin = createMemoryAdmin({
      definitions: async () => (await this.stores.opened()).domains.list(),
      provider: () => this.memoryProvider(),
      logger: this.logger,
    });
    this.principals = new PrincipalIdentities({
      logger: this.logger,
      surface: () => ctx.get("qaSurface"),
      config: () => this.config(),
    });
    const toolDependencies = this.toolDependencies();
    this.tools = expertToolDefinitions(toolDependencies);
    this.foregroundTool = createDomainExpertTool(toolDependencies, true);
    this.applyEnabled();
    ctx.on(
      "agent/created",
      ({ agent }) => {
        this.bindResearchExpert(agent);
      },
      { global: true },
    );
    ctx.on(
      "agent/disposed",
      ({ agent }) => {
        this.foregroundDisposers.get(agent)?.();
        this.foregroundDisposers.delete(agent);
      },
      { global: true },
    );
    ctx.effect(
      () => () => this.clearForegroundTools(),
      "domain-experts.foreground-tools",
    );

    /*
     * There is no settings section to install any more: a field is editable live
     * exactly when its schema node carries `.volatile()`, and
     * the namespace is the profile entry id. The Host therefore serves the form
     * this plugin used to install, and `settings.configure({ auto: false })` is
     * deliberately not called: the browser half here is the domain catalog, not
     * a card over these fields, so the generated page is their only editor.
     *
     * A committed write moves the values inside the references this plugin was
     * handed and no fiber is remounted. Apply toggles that change service state
     * here; per-operation settings follow the document through `config()`.
     */
    ctx.effect(
      () =>
        ctx.on("loader/volatile-update", () => {
          this.applyEnabled();
          this.executionAudit.setEnabled(this.config().executionAuditEnabled);
        }),
      "domain-experts.volatile-config",
    );

    ctx.effect(
      () => () => {
        this.executionAudit.close();
        void this.stores.close();
      },
      "domain-experts.storage",
    );
    this.logger.info("domain-experts/ready", {
      enabled: resolved.enabled,
      provider: resolved.subagentProvider,
    });
  }

  /**
   * The configuration as one operation sees it.
   *
   * The references the Host hands this plugin are stable and always current, so
   * one snapshot per call is what keeps a committed settings write from being
   * frozen into a value captured at startup.
   */
  private config(): ResolvedConfig {
    return resolveConfig(snapshotConfig(this.entry));
  }

  // ------------------------------------------------------------------- tools

  /** Register or withdraw the agent tools as `enabled` flips. */
  private applyEnabled(): void {
    const next = syncToolAvailability({
      available: this.toolAvailability,
      disposers: this.toolDisposers,
      logger: this.logger,
      register: (definition) => this.ctx.tools.register(definition),
      tools: this.tools,
      wanted: this.config().enabled,
    });
    if (next === undefined) return;
    this.toolAvailability = next.available;
    this.toolDisposers = next.disposers;
    if (next.available)
      for (const agent of this.ctx.get("agents")?.list() ?? [])
        this.bindResearchExpert(agent);
    else this.clearForegroundTools();
  }

  private bindResearchExpert(agent: Agent): void {
    if (
      !this.toolAvailability ||
      agent.session.header.agentPreset !== "qa-research" ||
      this.foregroundDisposers.has(agent)
    )
      return;
    if (
      agent.ctx.tools.get(this.foregroundTool.name, agent) !==
      this.tools.get(this.foregroundTool.name)
    )
      return;
    const surface = () =>
      this.ctx.get("qaSurface") as
        | {
            toolAllowedForAgent?: (
              agent: Agent,
              name: string,
            ) => boolean | undefined;
          }
        | undefined;
    this.foregroundDisposers.set(
      agent,
      agent.ctx.tools.register(this.foregroundTool, {
        // Scoped definitions bypass inherited masks. Preserve the QA admission
        // decision when it changes after the agent has been materialized.
        when: () =>
          surface()?.toolAllowedForAgent?.(agent, this.foregroundTool.name) !==
          false,
      }),
    );
  }

  private clearForegroundTools(): void {
    for (const dispose of this.foregroundDisposers.values()) dispose();
    this.foregroundDisposers.clear();
  }

  private toolDependencies(): ToolDependencies {
    return {
      list: async () =>
        domainListings((await this.stores.opened()).domains.list()),
      requireDefinition: (id) => this.requireDefinition(id),
      run: (input) => this.runExpertSafely(input),
      activeRun: (sessionId) => this.tracker.find(sessionId),
      callerDomain: (agent, signal) =>
        callerDomainOf(
          this.tracker,
          subagentsFaceOf(this.ctx.subagents),
          agent,
          signal,
        ),
      delegationVerdict: (callerDomainId, targetDomainId) =>
        delegationVerdictFrom(
          this.stores.handles,
          callerDomainId,
          targetDomainId,
        ),
      parallelBudget: (callerSessionId, callerDomain) =>
        parallelBudgetOf(
          this.tracker.countForCaller(callerSessionId),
          this.parallelLimit(callerSessionId, callerDomain),
        ),
      memory: () => this.memoryProvider(),
      logger: this.logger,
    };
  }

  private parallelLimit(
    callerSessionId: string,
    callerDomain: string | null,
  ): number {
    return (
      this.tracker.find(callerSessionId)?.maxParallel ??
      (callerDomain === null
        ? undefined
        : this.stores.handles?.domains.get(callerDomain)?.delegation
            .maxParallel) ??
      this.config().defaultMaxParallel
    );
  }

  /** The memory provider the deployment selected. */
  private memoryProvider(): DomainMemoryProvider {
    return this.memoryProviders.require(this.config().defaultMemoryProvider);
  }

  /** What the service supplies before one expert's memory is answered. */
  private get memoryAccess(): MemoryAccess {
    return {
      domain: (domainId) => this.requireDefinition(domainId),
      provider: () => this.memoryProvider(),
      owner: () => this.principals.unattributedOwner(),
    };
  }

  // ---------------------------------------------------------------- resolver

  private resolverDependencies(handles: StorageHandles): ResolverDependencies {
    return {
      domains: handles.domains,
      scopeProviders: this.scopeProviders,
      memoryProviders: this.memoryProviders,
      workers: this.workers,
      memoryProviderId: this.config().defaultMemoryProvider,
      recallLimit: this.config().recallLimit,
    };
  }

  /** What one expert run reads off the live service. */
  private executionDependencies(
    handles: StorageHandles,
  ): ExecutionDependencies {
    return {
      resolver: this.resolverDependencies(handles),
      subagents: subagentsFaceOf(this.ctx.subagents),
      subagentProvider: this.config().subagentProvider,
      tracker: this.tracker,
      parallelLimit: (callerSessionId, callerDomain) =>
        this.parallelLimit(callerSessionId, callerDomain),
      audits: this.audits,
      executionAudit: this.executionAudit,
      logger: this.logger,
      now: Date.now,
      perUserMemory: this.principals.perUserMemory(),
      principalOf: (sessionId) => this.principals.principalOf(sessionId),
      approveModelSwitch: (request) =>
        approveExpertModelSwitch(this.ctx, request),
      startActivation: (spec, filter, budget) =>
        startRestrictedExpert(
          this.ctx,
          subagentsFaceOf(this.ctx.subagents),
          spec,
          filter,
          budget,
        ),
    };
  }

  /**
   * The persisted definition of one enabled domain.
   *
   * Waiting for the store is part of the contract, not a formality; the rule and
   * the reason for it are `CatalogStores.addressed`.
   */
  private async requireDefinition(id: string): Promise<DomainDefinition> {
    return await this.stores.definition(id);
  }

  private async runExpertSafely(
    input: ExpertRunInput,
  ): Promise<DomainExpertResult> {
    const handles = await this.stores.opened();
    return await runExpert(this.executionDependencies(handles), input);
  }

  // -------------------------------------------------------- extension seams

  /** Register a scope provider (design §35). */
  registerScopeProvider(
    provider: Parameters<ScopeProviderRegistry["register"]>[0],
  ): () => void {
    return this.scopeProviders.register(provider);
  }

  /** Register a memory backend (design §35). */
  registerMemoryProvider(
    provider: Parameters<MemoryProviderRegistry["register"]>[0],
  ): () => void {
    return this.memoryProviders.register(provider);
  }

  /** Register a functional worker (design §35). */
  registerWorker(
    worker: Parameters<WorkerRegistry["register"]>[0],
  ): () => void {
    return this.workers.register(worker);
  }

  /** The resolved scope of one expert, without running it. */
  async resolveDomainScope(domainId: string): Promise<ResolvedScopeResult> {
    return guarded(async () => {
      const handles = await this.stores.opened();
      return accepted({
        profile: await expertProfile(
          this.resolverDependencies(handles),
          await this.requireDefinition(domainId),
          this.principals.unattributedOwner(),
        ),
      });
    }, scopeRefusal);
  }

  // -------------------------------------------------------- remote contract

  private requireHostOperator(
    code: "CATALOG_ACCESS_DENIED" | "DOMAIN_ACCESS_DENIED",
    message: string,
  ): void {
    // Gateway binds the Host-attested principal to each invocation. Calls
    // without a Remote invocation come from trusted in-process Host code.
    const invocation = this.ctx.invocation;
    if (
      invocation !== undefined &&
      invocation.peer.principal.kind !== "owner"
    ) {
      throw new DomainExpertsError(code, message);
    }
  }

  private async operatorCatalog() {
    this.requireHostOperator(
      "CATALOG_ACCESS_DENIED",
      "Only the Host operator can transfer a domain catalog.",
    );
    return (await this.stores.opened()).domains;
  }

  private requireDomainEditor(): void {
    this.requireHostOperator(
      "DOMAIN_ACCESS_DENIED",
      "Only the Host operator can change domain settings.",
    );
  }

  @Remote("exportCatalog")
  async exportCatalog(): Promise<CatalogExportResult> {
    return guarded(
      async () => {
        const catalog = await this.operatorCatalog();
        return accepted({ document: catalog.exportCatalog() });
      },
      (error) => catalogRefused(error, { document: "" }),
    );
  }

  @Remote("previewCatalogImport")
  async previewCatalogImport(
    document: string,
    mode: CatalogImportMode,
  ): Promise<CatalogPreviewResult> {
    return guarded<CatalogPreviewResult>(
      async () => {
        const catalog = await this.operatorCatalog();
        return accepted({ preview: catalog.previewImport(document, mode) });
      },
      (error) => catalogRefused(error, { preview: null }),
    );
  }

  @Remote("applyCatalogImport")
  async applyCatalogImport(
    document: string,
    mode: CatalogImportMode,
    token: string,
  ): Promise<CatalogApplyResult> {
    return guarded(
      async () => {
        const catalog = await this.operatorCatalog();
        return accepted({
          changed: await catalog.applyImport(document, mode, token),
        });
      },
      (error) => catalogRefused(error, { changed: 0 }),
    );
  }

  @Remote("listDomains")
  async listDomains(): Promise<DomainListResult> {
    return guarded(async () => {
      const handles = await this.stores.opened();
      return accepted({
        domains: await domainSummaries(
          handles.domains,
          this.resolverDependencies(handles),
          this.principals.unattributedOwner(),
        ),
      });
    }, domainListRefusal);
  }

  @Remote("getDomain")
  async getDomain(domainId: string): Promise<DomainGetResult> {
    return guarded(async () => {
      const handles = await this.stores.opened();
      return accepted({ domain: handles.domains.get(domainId.trim()) ?? null });
    }, domainGetRefusal);
  }

  @Remote("draftDomain")
  draftDomain(domainId: string): DomainWriteResult {
    return domainDraft(domainId.trim(), this.config(), Date.now());
  }

  @Remote("inspectDraft")
  async inspectDraft(
    definition: DomainDefinition,
  ): Promise<DraftInspectionResult> {
    return guarded(async () => {
      const handles = await this.stores.opened();
      return draftInspection(handles.domains.inspectDraft(definition));
    }, draftInspectionRefusal);
  }

  @Remote("createDomain")
  async createDomain(definition: DomainDefinition): Promise<DomainWriteResult> {
    return guarded(async () => {
      this.requireDomainEditor();
      const handles = await this.stores.opened();
      return accepted({
        domain: await handles.domains.create(definition, (draft, existing) =>
          this.scopeProviders.validateChanges(draft, existing),
        ),
      });
    }, domainWriteRefusal);
  }

  @Remote("updateDomain")
  async updateDomain(definition: DomainDefinition): Promise<DomainWriteResult> {
    return guarded(async () => {
      this.requireDomainEditor();
      const handles = await this.stores.opened();
      return accepted({
        domain: await handles.domains.update(definition, (draft, existing) =>
          this.scopeProviders.validateChanges(draft, existing),
        ),
      });
    }, domainWriteRefusal);
  }

  @Remote("saveDomainFromEditor")
  async saveDomainFromEditor(
    definition: DomainDefinition,
    create: boolean,
    providerEdits: readonly ScopeProviderFormEdit[],
  ): Promise<DomainWriteResult> {
    return guarded(async () => {
      this.requireDomainEditor();
      const { domains } = await this.stores.opened();
      const prepare = (
        draft: DomainDefinition,
        existing: DomainDefinition | undefined,
      ) =>
        this.scopeProviders.prepareEditorDraft(draft, existing, providerEdits);
      return accepted({
        domain: create
          ? await domains.create(definition, prepare)
          : await domains.update(definition, prepare),
      });
    }, domainWriteRefusal);
  }

  @Remote("setDomainEnabled")
  async setDomainEnabled(
    domainId: string,
    enabled: boolean,
  ): Promise<DomainWriteResult> {
    return guarded(async () => {
      this.requireDomainEditor();
      const handles = await this.stores.opened();
      return accepted({
        domain: await handles.domains.setEnabled(domainId.trim(), enabled),
      });
    }, domainWriteRefusal);
  }

  @Remote("deleteDomain")
  async deleteDomain(domainId: string): Promise<DomainDeleteResult> {
    return guarded(async () => {
      this.requireDomainEditor();
      const handles = await this.stores.opened();
      return accepted({
        deleted: await handles.domains.remove(domainId.trim()),
      });
    }, domainDeleteRefusal);
  }

  @Remote("resolveScope")
  resolveScope(domainId: string): Promise<ResolvedScopeResult> {
    return this.resolveDomainScope(domainId);
  }

  @Remote("catalog")
  catalog(): CatalogResult {
    return accepted({
      scopeProviders: this.scopeProviders.info(),
      memoryProviders: this.memoryProviders.info(),
      workers: this.workers.info(),
      tools: catalogTools(this.tools.keys()),
      memoryNamespaces: memoryNamespacesOf(
        this.stores.handles,
        this.memoryProviders,
        this.config().defaultMemoryProvider,
      ),
    });
  }

  @Remote("inspectMemory")
  async inspectMemory(
    domainId: string,
    namespace: string,
    limit: number,
  ): Promise<MemoryInspectResult> {
    return inspectDomainMemory(this.memoryAccess, domainId, namespace, limit);
  }

  @Remote("clearMemory")
  async clearMemory(
    domainId: string,
    namespace: string,
  ): Promise<MemoryClearResult> {
    return clearDomainMemory(
      this.memoryAccess,
      domainId,
      namespace,
      this.logger,
    );
  }

  @Remote("testExpert")
  async testExpert(
    domainId: string,
    task: string,
    parentSessionId: string,
    structuredOutput?: boolean,
  ): Promise<ExpertRunResult> {
    return this.runTestExpert(
      domainId,
      task,
      parentSessionId,
      structuredOutput,
    );
  }

  /** In-process review input only: never exposes durable attachment refs through Remote. */
  async reviewExpert(
    domainId: string,
    task: string,
    parentSessionId: string,
    images: NonNullable<ExpertRunInput["images"]>,
  ): Promise<ExpertRunResult> {
    return this.runTestExpert(domainId, task, parentSessionId, true, images);
  }

  /** Explicit capability: the caller can require enforced, cancellable review limits. */
  async reviewExpertBounded(
    domainId: string,
    task: string,
    parentSessionId: string,
    images: NonNullable<ExpertRunInput["images"]>,
    budget: NonNullable<ExpertRunInput["budget"]>,
  ): Promise<ExpertRunResult> {
    return this.runTestExpert(
      domainId,
      task,
      parentSessionId,
      true,
      images,
      budget,
    );
  }

  private async runTestExpert(
    domainId: string,
    task: string,
    parentSessionId: string,
    structuredOutput?: boolean,
    images: NonNullable<ExpertRunInput["images"]> = [],
    budget?: ExpertRunInput["budget"],
  ): Promise<ExpertRunResult> {
    return guarded(async () => {
      const { handles, definition } = await this.stores.addressed(domainId);
      const parent = testParentOf(
        agentsFaceOf(this.ctx.agents),
        parentSessionId,
      );
      if (
        parent === undefined ||
        (images.length > 0 &&
          String(parent.session.header.id) !== parentSessionId)
      ) {
        throw missingTestParent();
      }
      return accepted({
        result: await runExpert(this.executionDependencies(handles), {
          ...testRunInput(parent, definition, task, structuredOutput),
          images,
          ...(budget === undefined ? {} : { budget, signal: budget.signal }),
        }),
      });
    }, expertRunRefusal);
  }

  @Remote("recentAudits")
  recentAudits(limit: number): AuditListResult {
    return accepted({ entries: this.audits.recent(limit > 0 ? limit : 50) });
  }

  @Remote("queryExecutionAudits")
  queryExecutionAudits(query: ExecutionAuditQuery): ExecutionAuditResult {
    try {
      this.requireHostOperator(
        "DOMAIN_ACCESS_DENIED",
        "Only the Host operator can read the execution archive.",
      );
    } catch (error) {
      if (!(error instanceof DomainExpertsError)) throw error;
      return auditQueryRefused(error.code, error.message);
    }
    return this.executionAudit.query(query);
  }
}

export {
  ConfigSchema,
  resolveConfig,
  snapshotConfig,
  DEFAULT_MEMORY_PROVIDER,
  DEFAULT_SUBAGENT_PROVIDER,
} from "./config.js";
export type {
  Config as DomainExpertsConfig,
  LiveConfig,
  ResolvedConfig,
} from "./config.js";
export { DomainExpertsError, isDomainExpertsError } from "./host/errors.js";
export { AuditRing } from "./host/audit.js";
export { RunTracker, runExpert } from "./host/execution.js";
export { delegationVerdictOf, parallelBudgetOf } from "./host/policy.js";
export { DomainRegistry } from "./host/registry.js";
export { composePersona, BASE_POLICY, ANSWER_FORMAT } from "./host/persona.js";
export {
  memoryEntries,
  memoryOwnerOf,
  resolveExpert,
  DEPLOYMENT_MEMORY_OWNER,
  EXPERT_INFRASTRUCTURE_TOOLS,
  TOOL_ALIASES,
  type MemoryOwner,
  type ResolverDependencies,
  type ResolveInput,
} from "./host/resolver.js";
export {
  decidePath,
  globMatches,
  compileGlob,
  pathRulesOf,
  isWriteAllowed,
  type PathDecision,
} from "./host/scopes/path-guard.js";
export {
  createFilesystemProvider,
  resolveWithinRoot,
  resolveAllWithinRoot,
  FILESYSTEM_PROVIDER_ID,
} from "./host/scopes/filesystem.js";
export {
  ScopeProviderRegistry,
  type DomainScopeProvider,
} from "./host/scopes/registry.js";
export {
  MemoryProviderRegistry,
  type DomainMemoryProvider,
} from "./host/memory/registry.js";
export {
  createBuiltinMemoryProvider,
  memoryKeyOf,
  BUILTIN_MEMORY_PROVIDER_ID,
} from "./host/memory/builtin.js";
export {
  createSqliteMemoryProvider,
  SQLITE_MEMORY_PROVIDER_ID,
  type MemoryImportReport,
  type SqliteMemoryProvider,
  type SqliteMemoryProviderOptions,
} from "./host/memory/sqlite.js";
// The scorer and the record builder travel with the provider they keep honest:
// a third-party memory provider added through `registerMemoryProvider` has to
// answer with the same records in the same order, and cannot be held to that by
// a contract it has to reimplement.
export {
  buildMemoryRecord,
  clampLimit,
  compareRecords,
  compareScored,
  countHits,
  searchTextOf,
  tokenize,
  type MemoryTable,
} from "./host/memory/shared.js";
export { WorkerRegistry, type DomainWorker } from "./host/workers/registry.js";
export { parseExpertAnswer, textOfBlocks } from "./host/result.js";
export {
  memoryRecordSchema,
  domainRecordSchema,
  validateDomainDefinition,
  parseDomainDefinition,
  normalizeDomainDefinition,
} from "./host/schema.js";
export type * from "./types.js";
export default DomainExpertsService;
