import type { Agent } from "@deepseek-ai/dsh-agent";
import type { Context } from "@deepseek-ai/cordis";
import { scopeChainOf, type ScopeKey } from "@deepseek-ai/dsh-scope";
import type { SkillSummary } from "@deepseek-ai/dsh-skill";
import type {
  QaCapabilityDescriptor,
  QaCapabilitySourceKind,
  QaSkillDescriptor,
} from "../types.js";
import { QA_USER_SKILLS_SOURCE } from "../personal-skills/provider.js";
import { parseQaSkillMetadata } from "./skill-metadata.js";
import { qaAgentScope } from "../agent-scope.js";
import { visibleToolDefinitions } from "../tool-registry.js";

export interface CapabilityCatalogSnapshot {
  readonly descriptors: readonly QaCapabilityDescriptor[];
  readonly toolIds: ReadonlySet<string>;
  /** Installed skills a model-facing catalog may list. */
  readonly skillIds: ReadonlySet<string>;
  /** Installed skills a person may invoke, including model-hidden ones. */
  readonly userSkillIds: ReadonlySet<string>;
  /**
   * The subset {@link userSkillIds} this account owns: what its own skills root
   * contributes, never the deployment's shared root. The access model hands
   * these to their owner without a role grant.
   */
  readonly ownUserSkillIds: ReadonlySet<string>;
  readonly skills: ReadonlyMap<string, SkillSummary>;
  /** Normalized `metadata.qa-surface` of every discovered skill. */
  readonly skillMetadata: ReadonlyMap<string, QaSkillDescriptor>;
}

/**
 * The viewing scope of one preset read, plus the release of the revision lease
 * the preset registry hands it out with. The caller owns the lease for exactly
 * as long as the read it borrowed the scope for.
 */
export interface QaPresetScopeLease {
  readonly key: ScopeKey;
  release(): Promise<void>;
}

function toolSource(name: string): {
  readonly kind: QaCapabilitySourceKind;
  readonly name?: string;
} {
  if (name.startsWith("mcp__")) {
    const server = name.slice(5).split("__", 1)[0];
    return { kind: "mcp", ...(server === "" ? {} : { name: server }) };
  }
  if (name.startsWith("qa_") || name.startsWith("document_")) {
    return { kind: "plugin", name: "dsh-qa-surface" };
  }
  return { kind: "core" };
}

function skillSource(skill: SkillSummary): QaCapabilityDescriptor["source"] {
  const kind: QaCapabilitySourceKind =
    skill.provider.includes("filesystem") || skill.source.includes("project")
      ? "filesystem"
      : skill.source === "runtime"
        ? "runtime"
        : "plugin";
  return { kind, name: skill.provider || skill.source };
}

/** Read-only adapter over the current DSH registries. */
export class QaCapabilityCatalog {
  constructor(
    private readonly ctx: Context,
    private readonly additionalToolNames: () => readonly string[] = () => [],
    /** Role ids used to report unknown subrole ids in skill metadata. */
    private readonly knownSubroles: () => readonly string[] = () => [],
    /**
     * The viewing scope an administrator's catalog is read with, for callers
     * that have no agent of their own. Skills and tools an agent preset mounts
     * (a kit's skill catalog, the preset's tool family) live in that preset's
     * scope, so a global-only read reported an almost empty catalog: the
     * administrator could neither see nor grant what every chat mounts.
     * Resolving the scope may compose the preset; a failure degrades to the
     * global view instead of failing the page.
     */
    private readonly presetScope: () => Promise<
      QaPresetScopeLease | undefined
    > = () => Promise.resolve(undefined),
  ) {}

  async snapshot(
    agent?: Agent,
    accountCwd?: string,
  ): Promise<CapabilityCatalogSnapshot> {
    if (agent !== undefined) return await this.readCatalog(agent, undefined);
    // An administrator's page has no agent of its own: the catalog is read in
    // the pinned preset's scope, and the lease that scope came with is held for
    // exactly this read.
    const lease = await this.resolvePresetScope();
    try {
      return await this.readCatalog(undefined, lease?.key, accountCwd);
    } finally {
      await lease?.release();
    }
  }

  private async readCatalog(
    agent: Agent | undefined,
    scope: ScopeKey | undefined,
    accountCwd?: string,
  ): Promise<CapabilityCatalogSnapshot> {
    const viewingScope = agent === undefined ? scope : qaAgentScope(agent);
    // Keep preset tools discoverable after the session mask hides capabilities
    // awaiting a skill grant. Discovery never lifts a mask or admits execution.
    const scopes = scopeChainOf(viewingScope);
    const definitions = new Map(
      (scopes.length === 0 ? [undefined] : scopes.reverse()).flatMap((key) =>
        visibleToolDefinitions(this.ctx.tools, key).map(
          (definition) => [definition.name, definition] as const,
        ),
      ),
    );
    const toolDescriptors: QaCapabilityDescriptor[] = [
      ...definitions.values(),
    ].map((definition) => ({
      type: "tool" as const,
      id: definition.name,
      title: definition.name,
      ...(definition.description === undefined
        ? {}
        : { description: definition.description }),
      source: toolSource(definition.name),
      status: "available" as const,
    }));
    const mountedToolIds = new Set(toolDescriptors.map(({ id }) => id));
    for (const id of this.additionalToolNames()) {
      if (mountedToolIds.has(id)) continue;
      mountedToolIds.add(id);
      toolDescriptors.push({
        type: "tool",
        id,
        title: id,
        source: toolSource(id),
        status: "available",
      });
    }

    const registry = this.ctx.get("skills") as Context["skills"] | undefined;
    const cwd = agent?.session.header.cwd ?? accountCwd;
    const lookup: { scope?: ScopeKey; cwd?: string } = {
      ...(viewingScope === undefined ? {} : { scope: viewingScope }),
      ...(cwd === undefined ? {} : { cwd }),
    };
    const skillList =
      registry === undefined ? [] : (await registry.snapshot(lookup)).skills;
    const skills = new Map(skillList.map((skill) => [skill.name, skill]));
    const userInvocable = skillList.filter(
      ({ invocation }) => invocation.userInvocable,
    );
    const skillDescriptors: QaCapabilityDescriptor[] = skillList.map(
      (skill) => ({
        type: "skill",
        id: skill.name,
        title: skill.name,
        description: skill.description,
        source: skillSource(skill),
        status: "available",
        modelInvocable: skill.invocation.modelInvocable,
        userInvocable: skill.invocation.userInvocable,
      }),
    );
    const descriptors = [...toolDescriptors, ...skillDescriptors].sort(
      (left, right) =>
        left.type.localeCompare(right.type) || left.id.localeCompare(right.id),
    );
    return Object.freeze({
      descriptors: Object.freeze(descriptors),
      toolIds: new Set(toolDescriptors.map(({ id }) => id)),
      skillIds: new Set(
        skillList
          .filter(({ invocation }) => invocation.modelInvocable)
          .map(({ name }) => name),
      ),
      userSkillIds: new Set(userInvocable.map(({ name }) => name)),
      ownUserSkillIds: new Set(
        userInvocable
          .filter(({ source }) => source === QA_USER_SKILLS_SOURCE)
          .map(({ name }) => name),
      ),
      skills,
      skillMetadata:
        registry === undefined
          ? new Map<string, QaSkillDescriptor>()
          : await this.readSkillMetadata(registry, skillList, lookup),
    });
  }

  /**
   * The scope lease an administrator's catalog is read with. A deployment that
   * pins QA chats to an agent preset gets that preset's standing scope; without
   * a pinned preset there is no scope to borrow, and the read stays global.
   */
  private async resolvePresetScope(): Promise<QaPresetScopeLease | undefined> {
    try {
      return await this.presetScope();
    } catch (error: unknown) {
      // A preset the deployment cannot compose is an operator problem this
      // page is not the place to surface: the global view is still readable.
      this.ctx.logger.warn(
        `qa-surface: could not resolve the QA preset scope for the capability catalog: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return undefined;
    }
  }

  /**
   * Read `metadata.qa-surface` of every discovered skill.
   *
   * The registry exposes metadata on loaded definitions only, so discovery has
   * to fetch each body once. A provider that fails or a skill that disappears
   * between the two reads degrades to the fail-closed descriptor instead of
   * failing the whole catalog.
   */
  private async readSkillMetadata(
    registry: Context["skills"],
    skillList: readonly SkillSummary[],
    lookup: { readonly scope?: ScopeKey; readonly cwd?: string },
  ): Promise<ReadonlyMap<string, QaSkillDescriptor>> {
    const known = new Set(this.knownSubroles());
    const metadata = new Map<string, QaSkillDescriptor>();
    for (const skill of skillList) {
      let definition: Awaited<ReturnType<Context["skills"]["get"]>>;
      try {
        definition = await registry.get(skill.name, lookup);
      } catch {
        definition = undefined;
      }
      metadata.set(
        skill.name,
        parseQaSkillMetadata(skill.name, definition?.metadata, known),
      );
    }
    return metadata;
  }
}

export function withMissingCapabilities(
  descriptors: readonly QaCapabilityDescriptor[],
  configuredTools: readonly string[],
  configuredSkills: readonly string[],
): readonly QaCapabilityDescriptor[] {
  const keys = new Set(descriptors.map(({ type, id }) => `${type}:${id}`));
  const missing: QaCapabilityDescriptor[] = [];
  for (const id of configuredTools) {
    if (!keys.has(`tool:${id}`)) {
      missing.push({
        type: "tool",
        id,
        title: id,
        source: { kind: "plugin" },
        status: "missing",
      });
    }
  }
  for (const id of configuredSkills) {
    if (!keys.has(`skill:${id}`)) {
      missing.push({
        type: "skill",
        id,
        title: id,
        source: { kind: "plugin" },
        status: "missing",
      });
    }
  }
  return Object.freeze([...descriptors, ...missing]);
}
