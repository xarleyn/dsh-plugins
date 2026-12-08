import path from "node:path";
import { createPrivateKey, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { SourceTurns, sourceDenied } from "./search-sources/turns.js";
import { sourceTool, SOURCE_READER_TOOL } from "./search-sources/tool.js";
import { archivePort } from "./search-sources/protocol.js";
import { ArchiveGateway } from "./search-sources/gateway.js";
import { parseSlashLine as parseSourceLine } from "./slash/parser.js";
import { QaCodeSourceSelection } from "./code-source-selection.js";
import { qaDelegatedHeader } from "./shared/session-lineage.js";
import { qaAgentScope } from "./agent-scope.js";
import { isDelegatedStructuredResult } from "./enforcement/structured-result.js";
import {
  visibleToolDefinition,
  visibleToolDefinitions,
} from "./tool-registry.js";
import type { QaChatCodeSources } from "./types/code-sources.js";
import { defaultAccountsFilePath } from "./accounts/store.js";
import { QaChatSharingStore } from "./chat-sharing/store.js";
import { QaChatTransport } from "./chat-sharing/transport.js";
import { QaChatTurnGuard } from "./chat-sharing/turn-guard.js";
import { installQaNativeFence } from "./chat-sharing/native-fence.js";
import { QaIntegrationQuestionPolicy } from "./integration/question-policy.js";
import { QaAnswerModes } from "./answer-modes.js";
import type { QaAnswerMode } from "./shared/answer-modes.js";
import {
  qaChatPublishedFile,
  qaChatAttachmentPath,
} from "./chat-sharing/resources.js";
import { installQaChatUploads } from "./chat-sharing/uploads.js";
import type {
  QaChatAccess,
  QaChatGrant,
  QaChatMode,
  QaChatAuthor,
  QaChatJson,
} from "./chat-sharing/types.js";
import type {
  SessionPageRequest,
  SessionFollowRequest,
  SessionPromptRequest,
  SessionPromptValue,
  SessionAttachmentRequest,
  SessionAttachmentValue,
  SessionRenameRequest,
  SessionRenameValue,
  SessionCancelValue,
  SessionUpdateQueueRequest,
  SessionUpdateQueueValue,
  SessionSearchRequest,
  SessionSelectModelRequest,
  SessionSelectModelValue,
} from "@deepseek-ai/dsh-api-session-controller/types";
import { forkQaSession } from "./session-fork-host.js";
import { createQaSession } from "./session-create.js";
import type {} from "@deepseek-ai/dsh-api-session-controller";
import type {} from "@deepseek-ai/dsh-agent-preset-registry";
import type {} from "@deepseek-ai/dsh-permission-presets";
import type {} from "@deepseek-ai/dsh-settings";
import type {} from "@deepseek-ai/dsh-tools";
import type {} from "@deepseek-ai/dsh-system-prompt";
import type { Agent } from "@deepseek-ai/dsh-agent";
import type { ScopeKey } from "@deepseek-ai/dsh-scope";
import { Remote, TypertRemoteService } from "@deepseek-ai/dsh-typert-protocol";
import { SessionId } from "@deepseek-ai/dsh-session/types";
import type { Context } from "@deepseek-ai/cordis";
import {
  createHostLoggerSink,
  getPluginLogger,
  type PluginLogger,
} from "@yadsh/dsh-plugin-log";
import {
  ConfigSchema,
  qaSurfaceVersion,
  readConfigRefs,
  resolveConfig,
} from "./config.js";
import type { QaSurfaceConfigRefs } from "./config.js";
import { createQaAccountRemotes } from "./account-remotes.js";
import type { QaAccountRemotes } from "./account-remotes.js";
import { QaAdminService } from "./admin/service.js";
import { QaMaintenanceStore } from "./admin/maintenance-store.js";
import type {
  QaMaintenanceInput,
  QaMaintenanceNotice,
  QaMaintenanceWindow,
} from "./types/maintenance.js";
import { QaQualityStore } from "./admin/quality-store.js";
import {
  createSessionEraser,
  createSessionLogReader,
} from "./admin/session-log.js";
import {
  createQaPersonalSkillRemotes,
  QaPersonalSkillsHost,
} from "./personal-skills/index.js";
import type { QaPersonalSkillRemotes } from "./personal-skills/index.js";
import { QaApprovalGate, type QaExpertModelApproval } from "./approvals.js";
import { QaAttestationError } from "./attestation.js";
import { QaFileDeleteGate } from "./qa-tools/file-delete-gate.js";
import { installQaFileWriteGate } from "./qa-tools/file-write-gate.js";
import { installMarkdownEditFeedback } from "./qa-tools/markdown-edit-feedback.js";
import { QaQuestionGate } from "./questions.js";
import { QaFormStore } from "./forms/store.js";
import { QaFormService } from "./forms/service.js";
import { QaFormGate } from "./forms/gate.js";
import {
  QaFormAttachmentAdapter,
  type QaFormHostAttachments,
} from "./forms/attachments.js";
import { formFailure, QaFormError } from "./forms/errors.js";
import type { QaFormCommand, QaFormResult, QaFormView } from "./forms/types.js";
import { QaSessionOwnership } from "./session-ownership.js";
import { createSessionPurge } from "./admin/session-purge.js";
import { QaChatDeletion } from "./chat-deletion.js";
import { QaAccountsError } from "./accounts/errors.js";
import { QaLlmIdentity } from "./llm-identity.js";
import { registerTurnFailureLog } from "./turn-failure-log.js";
import { entryRedirectRow } from "./entry-redirect.js";
import { qaKioskDeployment } from "./ui-mode.js";
import { registerQaNavigationRoute } from "./host-route.js";
import { qaPwaAppPath, qaPwaBootstrapRow, registerQaPwaRoute } from "./pwa.js";
import { QaOidcService, oidcRefusal } from "./oidc/service.js";
import { registerQaOidcRoute } from "./oidc/http.js";
import { makeLaunchTokenSource } from "./launch-token.js";
import { QaIntegrationPrincipalBindings } from "./integration-principals.js";
import { registerQaIntegrationRoutes } from "./integration/http.js";
import { createQaIntegrationRunner } from "./integration/host-runner.js";
import { QaIntegrationService } from "./integration/service.js";
import { QaPolicyAdmission } from "./secure-session.js";
import { QaAccessService } from "./access/service.js";
import {
  assertUserModelSelection,
  userModelOptions,
  selectUserModel,
} from "./access/model-choices.js";
import type { QaModelOptions } from "./types.js";
import { userInvocableSkillNames } from "./access/model.js";
import { parseSlashDraftTarget } from "./slash/draft-target.js";
import { buildSlashCatalog } from "./slash/catalog.js";
import {
  projectSearchSources,
  requireSearchSourceAccess,
} from "./slash/search-sources.js";
import { QA_USER_SKILLS_SOURCE } from "./personal-skills/provider.js";
import type { QaPresetScopeLease } from "./access/capability-catalog.js";
import { createQaSlashRemotes } from "./slash/remotes.js";
import type { QaSlashRemotes } from "./slash/remotes.js";
import { QaPromptNotes } from "./prompt-notes.js";
import { installQaToolLoop } from "./tool-loop.js";
import {
  QaRequestScheduler,
  qaRequestFamilyBusy,
  qaRequestRoots,
} from "./request-scheduler.js";
import { QaTools } from "./qa-tools/index.js";
import { docsDefaultVersionOf } from "./config-resolvers/tools.js";
import { QaProvenanceHost } from "./provenance/host-store.js";
import {
  defaultLegacyProvenanceFilePath,
  defaultQaProvenanceDirectoryPath,
  FileQaProvenanceSnapshotStore,
} from "./provenance/snapshot-store.js";
import { QaResourceReader } from "./provenance/resource-reader.js";
import {
  listWorkspaceDirectory,
  QaSourcePreviewError,
  type QaSourcePreviewReason,
} from "./provenance/file-preview.js";
import { existingQaUserWorkspace } from "./user-workspace.js";
import type { DocumentsFace } from "@yadsh/dsh-documents";
import type { QaAccountNotificationsInput } from "./types.js";
import type { QaDomainExpertsFace } from "./integration/expert-memory.js";
import type { QaTurnSources } from "./provenance/types.js";
import type {
  QaAccountProfileInput,
  QaAccountSession,
  QaAccountStartersInput,
  QaAccountUserPublic,
  QaApprovalDecision,
  QaClaimResult,
  QaDocumentPreview,
  QaSpreadsheetPreviewSelection,
  QaDocumentWorkflowStatus,
  QaIssuedServiceToken,
  QaHistoryFolderTarget,
  QaOwnedSessionsResult,
  QaLockdownProof,
  QaOwnershipEntry,
  QaPasswordResetRequest,
  QaPendingApproval,
  QaPendingQuestion,
  QaQuestionAnswerItem,
  QaQueueStatus,
  QaServiceTokenCreateInput,
  QaServiceTokenSummary,
  QaSurfaceConfig,
  ResolvedQaSurfaceConfig,
  QaAdminSkillScope,
  QaAdminSkillsView,
  QaExpertMemoryDraft,
  QaExpertMemoryPage,
  QaExpertMemoryPublicationDraft,
  QaExpertMemoryRecord,
  QaExpertMemoryScope,
  QaSkillDocument,
  QaSkillDraftInput,
  QaSkillRemoval,
  QaSkillSummary,
  QaSkillToolDescriptor,
  QaSkillValidation,
  QaSourceFilePreview,
  QaWhoamiResult,
  QaWorkspaceFile,
  QaWorkspaceFileChunk,
  QaWorkspaceListing,
  QaPrincipal,
  QaAccessAdminSnapshot,
  QaAdminAuditEvent,
  QaAdminOverview,
  QaAdminPage,
  QaAdminUserDetail,
  QaAdminUserRow,
  QaAdminUserUpdate,
  QaAuditQuery,
  QaCapabilitySelection,
  QaConversationDetail,
  QaConversationDeletion,
  QaChatDeletionResult,
  QaConversationQuery,
  QaConversationReview,
  QaConversationReviewInput,
  QaConversationSummary,
  QaCurrentAccess,
  QaFeedbackHarvestEntry,
  QaFeedbackHarvestResult,
  QaFeedbackQuery,
  QaFeedbackRow,
  QaMessageFeedback,
  QaMessageFeedbackInput,
  QaModelCatalogEntry,
  QaModelPair,
  QaQualityMetrics,
  QaReviewQueueItem,
  QaReviewQueueRow,
  QaSessionAccess,
  QaSlashCatalog,
  QaSlashExecution,
  QaSlashSubmitAttachment,
  QaSkillActivationRecord,
  QaSkillAssignmentOverride,
  QaSubrole,
  QaUserAccess,
  QaUserQuery,
} from "./types.js";

export const name = "qa-surface";
export const inject = [
  "agents",
  "sessions",
  "agentPresets",
  "permissionPresets",
  "tools",
  "systemPrompt",
  "workspaceRegistry",
  "sessionController",
  "llm",
];
// One home for the namespace: the browser card binds to the same constant
// through `src/shared/settings.ts`, which avoids importing this module (and
// schemastery with it) into the page.
import { QA_SURFACE_SETTINGS_NAMESPACE } from "./shared/settings.js";
export { QA_SURFACE_SETTINGS_NAMESPACE };
export const Config = ConfigSchema;

declare module "@deepseek-ai/cordis" {
  interface Context {
    qaSurface: QaSurface;
  }
}

const CONFIGURATION_ERROR = "Assistant configuration is unavailable.";

/** The `(reason: <code>)` marker contract shared with the attestation path. */
const ACCOUNTS_REASON_MARKER = /\(reason: ([a-z-]+)\)/u;

/**
 * Admission refusals that answer the browser correctly instead of reporting a
 * broken deployment: the chat on screen is of an older composition, was created
 * outside the QA policy, or is another conversation's delegated child. The
 * browser keeps reading it as a transcript and asks the Host again on every
 * panel refresh, so the journal takes a warning for these — a visitor opening a
 * chat is not an incident, and one refused chat used to write an ERROR pair per
 * Remote call.
 */
const ADMISSION_ANSWERS: ReadonlySet<string> = new Set([
  "composition-mismatch",
  "adoption-refused",
  "subagent-session",
]);

/**
 * The preview refusal codes the browser branches on. `unavailable` covers a
 * disabled capability, a chat without a cwd and an unreadable file alike; the
 * panel tells the audience the file may be gone, which is true of all three.
 */
function sourcePreviewRefusal(reason: QaSourcePreviewReason): Error {
  return new Error(`QA source preview refused the request (reason: ${reason})`);
}

/**
 * Key of the preset-registry scope lease's disposer. The registry implements it
 * as `Symbol.asyncDispose`; this project compiles against the ES2022 lib, which
 * does not name that well-known symbol, and a well-known symbol is reachable
 * through the global registry under the same key.
 */
const ASYNC_DISPOSE = Symbol.for("Symbol.asyncDispose");

function releaseScopeLease(lease: unknown): Promise<void> {
  const dispose = (lease as Record<symbol, (() => Promise<void>) | undefined>)[
    ASYNC_DISPOSE
  ];
  return dispose?.call(lease) ?? Promise.resolve();
}

/** Host companion: validates config, owns the admission boundary and the route. */
export class QaSurface extends TypertRemoteService {
  private sourceSelections?: QaCodeSourceSelection;

  private codeSourceStore(): QaCodeSourceSelection {
    return (this.sourceSelections ??= new QaCodeSourceSelection(
      path.join(path.dirname(defaultAccountsFilePath()), "qa-code-sources.db"),
      () => this.getConfig().codeSources,
      (id) => this.ctx.sessions.get(SessionId(id)),
      (id) => {
        const agent = this.ctx.agents.get(SessionId(id));
        return (
          agent !== undefined &&
          (agent.status === "running" ||
            agent.inbox.nextStep.length > 0 ||
            qaRequestFamilyBusy(this.ctx, agent) ||
            this.requestScheduler.status(id).waiting === true)
        );
      },
    ));
  }
  static inject = inject;
  static Config = ConfigSchema;

  private readonly source: () => QaSurfaceConfig;
  private readonly logger: PluginLogger;
  private readonly admission: QaPolicyAdmission;
  private readonly approvals: QaApprovalGate;
  private readonly fileDeleteGate: QaFileDeleteGate;
  private readonly userQuestions: QaQuestionGate;
  private formService?: QaFormService;
  private readonly formGate: QaFormGate;
  private readonly formAttachments: QaFormAttachmentAdapter;

  private forms(): QaFormService {
    return (this.formService ??= new QaFormService(
      new QaFormStore(
        path.join(path.dirname(defaultAccountsFilePath()), "qa-forms.db"),
      ),
      () => this.getConfig().forms,
      (session) =>
        this.accountRemotes.resolve(this.getConfig())?.ownerIdOf(session) ??
        session,
    ));
  }
  private readonly provenance: QaProvenanceHost;
  private readonly notes: QaPromptNotes;
  private readonly sourceTurns?: SourceTurns;
  private readonly answerModes: QaAnswerModes;
  /** Assigned after the admission gate; that gate only reads it per execution. */
  private readonly tools!: QaTools;
  /** Account-remote bodies; the wire signatures stay on this class. */
  private readonly accountRemotes: QaAccountRemotes;
  /** Roles, assignments, discovery and immutable per-session capability sets. */
  private readonly access: QaAccessService;
  /**
   * The administrative console: authorization, conversation queries over
   * stored logs, quality records and their aggregations.
   */
  private readonly admin: QaAdminService;
  private readonly chatDeletion: QaChatDeletion;
  /** Personal skills: storage, the DSH provider and the manual-edit watcher. */
  private readonly personalSkills: QaPersonalSkillsHost;
  /** Personal-skill remote bodies; the wire signatures stay on this class. */
  private readonly skillRemotes: QaPersonalSkillRemotes;
  /**
   * Slash-catalog and command-admission bodies. Admission, not execution:
   * the native skill and command runtimes stay the only things that know what
   * a `/name` means.
   */
  private readonly slashRemotes: QaSlashRemotes;
  private readonly launchToken: ReturnType<typeof makeLaunchTokenSource>;
  /** Root session principals attested for their owner, never for admin viewing. */
  private readonly integrationPrincipals = new QaIntegrationPrincipalBindings();
  private webServer:
    Parameters<typeof registerQaNavigationRoute>[0] | undefined;
  private disposeRoute: (() => void) | undefined;
  private pwaPath: string | undefined;
  private disposePwaRoute: (() => void) | undefined;
  private readonly oidc = new QaOidcService({
    config: () => this.getConfig(),
    accounts: () => this.accountRemotes.resolve(this.getConfig()),
  });
  private disposeOidcRoute: (() => void) | undefined;
  private oidcRouteKey: string | undefined;
  private routeKey: string | undefined;
  /**
   * The HTTP API an external application asks questions through. Constructed
   * always — it is cheap and stateless until a request arrives — and exposed
   * on the network only while the deployment turns it on.
   */
  private readonly integration: QaIntegrationService;
  private disposeIntegrationRoutes: (() => void) | undefined;
  private integrationRouteKey: string | undefined;
  /**
   * The quality store opens its file on first use, so a deployment that never
   * opens the admin console never grows one.
   */
  private qualityStore: QaQualityStore | undefined;
  private maintenanceStore: QaMaintenanceStore | undefined;
  private chatSharingStore: QaChatSharingStore | undefined;
  private readonly chatTransport: QaChatTransport;
  private readonly chatTurnGuard: QaChatTurnGuard;
  private readonly requestScheduler: QaRequestScheduler;

  private sharing(): QaChatSharingStore {
    const accounts = () => {
      const store = this.accountRemotes.resolve(this.getConfig());
      if (store === undefined)
        throw new Error("QA accounts are required for chat sharing.");
      return store;
    };
    accounts();
    return (this.chatSharingStore ??= new QaChatSharingStore(
      path.join(path.dirname(defaultAccountsFilePath()), "qa-chat-sharing.db"),
      accounts,
    ));
  }

  constructor(ctx: Context, entry: Partial<QaSurfaceConfigRefs> = {}) {
    super(ctx, "qaSurface", { namespace: "qaSurface" });
    // Every Config field is volatile, so the reference the Host hands here is
    // the one live source: each read folds its current snapshots, and a settings
    // write is visible on the next read without reloading the plugin.
    this.source = () => readConfigRefs(entry);
    ctx.effect(
      () =>
        ctx.on(
          "agent/created",
          ({ agent }) => {
            const { parentSession } = agent.session.header;
            if (
              parentSession !== undefined &&
              (qaDelegatedHeader(agent.session.header) ||
                agent.session.header.isSeeded === true)
            ) {
              this.codeSourceStore().inherit(
                String(agent.session.id),
                String(parentSession),
                this.admission.knowsSession(String(parentSession)),
              );
            }
          },
          { global: true },
        ),
      "dsh-qa-surface.code-source-inheritance",
    );
    ctx.effect(
      () => () => this.sourceSelections?.close(),
      "dsh-qa-surface.code-source-store",
    );
    ctx.effect(
      () => () => this.maintenanceStore?.close(),
      "dsh-qa-surface.maintenance-store",
    );
    this.requestScheduler = new QaRequestScheduler(
      () => this.getConfig().session.maxActiveRequests,
      () => qaRequestRoots(ctx, this.getConfig().session.maxActiveRequests > 0),
      Date.now,
      (agent) => qaRequestFamilyBusy(ctx, agent),
      // The ceiling one turn fills against, resolved per admission: a role or
      // an account that overrides the deployment's number is read here, where
      // the scheduler decides, not once at boot.
      (agent) => this.queueSlotsOverride(agent),
    );
    ctx.effect(
      () => this.requestScheduler.install(ctx),
      "dsh-qa-surface.request-queue",
    );
    this.logger = getPluginLogger({
      pluginId: "dsh-qa-surface",
      consoleSink: createHostLoggerSink(ctx.logger),
    });
    this.formAttachments = new QaFormAttachmentAdapter(
      () => this.forms(),
      () =>
        ctx.get("attachments") as unknown as QaFormHostAttachments | undefined,
      (sessionId, file) => this.admission.grantAttachmentFile(sessionId, file),
    );
    const deferRemoval = (error: unknown) => {
      this.logger.warn("admin.session-purge-cleanup-pending", {
        message: String(
          error instanceof Error && error.cause ? error.cause : error,
        ),
      });
    };
    const sessionPurge = createSessionPurge(
      (id) => this.provenance.dropSession(id),
      deferRemoval,
    );
    this.accountRemotes = createQaAccountRemotes({
      onOpen: (accounts) => {
        const restored = sessionPurge.recover(accounts);
        queueMicrotask(() => {
          void this.chatDeletion.recover(accounts).catch(deferRemoval);
        });
        return restored;
      },
      onRemovalRecoveryError: deferRemoval,
      getConfig: () => this.getConfig(),
      logger: this.logger,
    });
    ctx.effect(() => {
      const timer = setInterval(() => {
        try {
          const accounts = this.accountRemotes.resolve(this.getConfig());
          if (!accounts) return;
          try {
            accounts.recoverAccountRemovals();
          } finally {
            sessionPurge.recover(accounts);
            void this.chatDeletion.recover(accounts).catch(deferRemoval);
          }
        } catch (error) {
          deferRemoval(error);
        }
      }, 60_000);
      timer.unref();
      return () => clearInterval(timer);
    }, "qa-surface: pending session purge cleanup");
    // One durable-session reader for the whole plugin: the console lists the
    // deployment's conversations with it, and the access service tells a chat
    // from a delegated child with it.
    const sessionLog = createSessionLogReader(ctx);
    const sessionFiles = createSessionEraser();
    this.chatDeletion = new QaChatDeletion({
      log: sessionLog,
      files: sessionFiles,
      sharing: () => this.sharing(),
      logger: this.logger,
      fenceLive: (id) => this.admission.rejectSession(id),
      dropMetadata: (ids) => {
        this.quality().dropConversations(ids);
        for (const id of ids) {
          this.provenance.dropSession(id);
          this.formGate?.cancel(id);
          this.formService?.store.cancelSession(id);
          this.admission.forgetRejectedSession(id);
        }
      },
    });
    this.access = new QaAccessService(ctx, {
      accounts: () => this.accountRemotes.resolve(this.getConfig()),
      config: () => this.getConfig(),
      logger: this.logger,
      dynamicToolNames: () => this.tools?.catalogToolNames() ?? [],
      presetScope: () => this.qaPresetScope(),
      accountSkillWorkspace: (userId) =>
        this.source().searchSources?.length
          ? this.personalSkills.accountSkillWorkspace(userId)
          : undefined,
      sessionLog,
      // The record the sweep reclaims is the authorization boundary, not the
      // whole of what the deployment kept about a chat: the quality rows a
      // conversation owns outlive it unless they are dropped here.
      onVanishedSessions: (sessionIds) => {
        this.dropVanishedChats(sessionIds);
      },
    });
    this.personalSkills = new QaPersonalSkillsHost({
      ctx,
      getConfig: () => this.getConfig(),
      logger: this.logger,
    });
    this.admin = new QaAdminService({
      accounts: () => this.accountRemotes.resolve(this.getConfig()),
      quality: () => this.quality(),
      maintenance: () => this.maintenance(),
      roles: () => this.access.roles,
      access: () => this.access,
      sessionLog,
      sessionFiles,
      sessionPurge,
      onRemovalRecoveryError: deferRemoval,
      dropSources: (sessionId) => this.provenance.dropSession(sessionId),
      sharing: () => this.sharing(),
      // The console writes skills through the same service the owner's editor
      // uses, so an administrator's save is path-checked, validated and
      // published to DSH by exactly the one code path that already does it.
      skills: () => this.personalSkills.service,
      // Expert memory lives in another plugin, which a stand may not compose at
      // all and which may install after this one — so it is resolved per call,
      // exactly like the document service.
      domainExperts: () =>
        this.ctx.get("domainExperts") as QaDomainExpertsFace | undefined,
      logger: this.logger,
    });
    this.skillRemotes = createQaPersonalSkillRemotes({
      getConfig: () => this.getConfig(),
      logger: this.logger,
      skills: this.personalSkills.service,
      accounts: this.accountRemotes,
    });
    this.slashRemotes = createQaSlashRemotes({
      ctx,
      draftSkills: async (token, target) => {
        this.accountRemotes.resolve(this.getConfig());
        const preview = await this.access.slashDraftSkills(
          token,
          target.subroleId,
          target.adminPreview,
        );
        return {
          skills: preview.skills.map((skill) => ({
            name: skill.name,
            description: skill.description,
            modelInvocable: skill.invocation.modelInvocable,
            ...(skill.whenToUse === undefined
              ? {}
              : { whenToUse: skill.whenToUse }),
          })),
          grantedSkills:
            preview.policy === undefined
              ? undefined
              : userInvocableSkillNames(preview.policy),
        };
      },
      getConfig: () => this.getConfig(),
      logger: this.logger,
      sessionGrant: (token, sessionId, agent) =>
        this.slashSessionGrant(token, sessionId, agent),
    });
    this.admission = new QaPolicyAdmission(
      ctx,
      () => this.getConfig(),
      this.logger,
      // Identity half of admission; no-ops while accounts stay disabled.
      {
        enforceSessionAccess: (token, sessionId, facts) => {
          return this.accountRemotes
            .resolve(this.getConfig())
            ?.ensureSessionAccess(token, sessionId, facts);
        },
        userWorkspace: (userId, registeredWorkspacePath) =>
          existingQaUserWorkspace(registeredWorkspacePath, userId),
        // Read only by the integration API, whose caller proved an account
        // with a service token instead of a browser one. The ownership
        // record stays the authority either way.
        ownerIdOf: (sessionId) =>
          this.accountRemotes.resolve(this.getConfig())?.ownerIdOf(sessionId),
      },
      // Legacy account-free sessions retain the dynamic catalog behavior;
      // role-managed sessions authorize its known entries through the frozen
      // capability policy instead.
      (agent) => this.tools?.activeToolNames(agent) ?? [],
      async (owner, sessionId, agent) => {
        const result = await this.access.policyForSessionOwner(
          owner,
          sessionId,
          agent,
        );
        if (result) this.tools?.enableDefaultDocs(agent, result.policy.tools);
        return result;
      },
      () => this.tools?.catalogToolNames() ?? [],
      (sessionId) => this.access.modelPolicyFor(sessionId),
      // The integration API's own attestation writes the principal here, because
      // that is where the caller's account has just been matched against the
      // ownership record. The browser's `secureSession` remote keeps its own
      // write: there the compared identity is the token's.
      this.integrationPrincipals,
      {
        readEvents: async (sessionId) => {
          const result = await sessionLog.read(sessionId);
          return result.ok ? result.events : [];
        },
        restoreFiles: async (sessionId) => {
          if (this.getConfig().forms.enabled)
            await this.formAttachments.restore(sessionId);
        },
      },
      {
        has: (agent) => this.sourceTurns?.has(agent) ?? false,
        matchesSkill: (agent, name, messages) =>
          this.sourceTurns?.matchesSkill(agent, name, messages) ?? false,
      },
    );
    this.provenance = new QaProvenanceHost(
      ctx,
      () => this.getConfig(),
      // Sharded per chat and bounded by the resolved retention policy: the
      // turn path must never rewrite history it did not touch.
      new FileQaProvenanceSnapshotStore(
        defaultQaProvenanceDirectoryPath(),
        () => this.getConfig().sources.retention,
        defaultLegacyProvenanceFilePath(),
      ),
      (error) =>
        this.logger.error("sources.persistence-failed", {
          message: error instanceof Error ? error.message : String(error),
        }),
    );
    this.chatTransport = new QaChatTransport(
      ctx,
      () => this.sharing(),
      (token, id) => this.secureSession(token, id),
      (userId, id) => this.access.participantPolicy(userId, id),
      async (token, id, file) => {
        const chunk = await this.readWorkspaceFileChunk(
          token,
          id,
          file.path,
          0,
          null,
          file.sha256Prefix,
        );
        return { ...file, bytes: chunk.size };
      },
      async (id) => {
        const resolved = await ctx.sessionController.resolveAgent(
          SessionId(id),
        );
        if ("error" in resolved) throw resolved.error;
        return resolved.agent;
      },
    );
    this.chatTurnGuard = new QaChatTurnGuard(
      ctx,
      () => this.sharing(),
      (userId, id) => this.access.participantPolicy(userId, id),
      () => this.getConfig().accounts.enabled,
    );
    ctx.effect(
      () => () => {
        this.chatTurnGuard.dispose();
        this.chatSharingStore?.storage.close();
      },
      "dsh-qa-surface.chat-sharing",
    );
    ctx.inject(
      ["typertGateway", "connection", "connection.authentication"],
      (transportCtx) => {
        const dispose = installQaNativeFence(
          transportCtx,
          () => this.getConfig().accounts.enabled,
        );
        const disposeUploads = installQaChatUploads(
          transportCtx,
          () => this.sharing(),
          (token, id) => this.secureSession(token, id),
          this.formAttachments,
        );
        return async () => {
          dispose();
          await disposeUploads();
        };
      },
    );
    this.integration = new QaIntegrationService({
      getConfig: () => this.getConfig(),
      accounts: () => this.accountRemotes.resolve(this.getConfig()),
      runner: createQaIntegrationRunner({
        ctx,
        getConfig: () => this.getConfig(),
        accounts: () => this.accountRemotes.resolve(this.getConfig()),
        admission: this.admission,
        access: this.access,
        sessionLog,
        provenance: this.provenance,
        // Resolved per call, like the files panel does it: the document plugin
        // may install after this one, and a document attachment that arrives
        // before it did is refused with the caller's own fallback signal.
        documents: () => ctx.get("documents") as DocumentsFace | undefined,
        logger: this.logger,
      }),
      logger: this.logger,
      version: qaSurfaceVersion(),
    });
    // The one place a composed gate's `ask` becomes a decision for an attested
    // chat: refused outright while approvals are blocked, parked for the
    // operator's answer while they are interactive. The question seam shares
    // the ownership map: one chat, one surface answering it.
    const ownership = new QaSessionOwnership((sessionId) =>
      this.admission.knowsSession(sessionId),
    );
    ownership.install(ctx);
    if (process.env.QA_SOURCE_SIGNING_KEY) {
      const key = createPrivateKey(
        readFileSync(process.env.QA_SOURCE_SIGNING_KEY),
      );
      if (key.asymmetricKeyType !== "ed25519")
        throw new Error("Archive issuer requires an Ed25519 key.");
      const gateway = new ArchiveGateway(
        archivePort(process.env.QA_SOURCE_READER_PORT, 18791),
        archivePort(process.env.QA_SOURCE_AUTH_PORT, 18792),
        key,
      );
      const turns: SourceTurns = (this.sourceTurns = new SourceTurns(
        ctx,
        (agent) => agent.ctx.tools.register(reader),
      ));
      const reader = sourceTool(turns, gateway, this.logger);
      const unregister = ctx.tools.register(reader);
      ctx.effect(
        () => () => {
          unregister();
          turns.dispose();
          gateway.dispose();
        },
        "qa-surface: archive reader",
      );
    }
    this.answerModes = new QaAnswerModes(ctx, ownership);
    ctx.effect(
      () => () => this.answerModes.dispose(),
      "qa-surface: answer modes",
    );
    new QaLlmIdentity(ctx, {
      rootOf: (sessionId) => ownership.rootOf(sessionId),
      accounts: () => this.accountRemotes.resolve(this.getConfig()),
    });
    this.approvals = new QaApprovalGate(
      ctx,
      () => this.getConfig().interaction.approvals === "interactive",
      ownership,
      this.logger,
    );
    const integrationQuestionPolicy = new QaIntegrationQuestionPolicy(
      ctx,
      () => this.accountRemotes.resolve(this.getConfig()),
      (id) => ownership.rootOf(id),
    );
    ctx.effect(
      () => () => integrationQuestionPolicy.dispose(),
      "qa-surface: integration question policy",
    );
    this.userQuestions = new QaQuestionGate(
      ctx,
      () => this.getConfig().interaction.questions === "interactive",
      ownership,
      this.logger,
      (agent) =>
        this.formGate?.hasSession(
          ownership.rootOf(String(agent.session.id)) ?? "",
        )
          ? "blocked"
          : integrationQuestionPolicy.mode(agent),
      {
        prepare: (request) => this.answerModes.prepareQuestion(request),
        answered: (request, answer) =>
          this.answerModes.answered(request, answer),
        cancelled: (request) => this.answerModes.cancelled(request),
      },
      () => this.getConfig().interaction.questionTimeoutMinutes,
    );
    this.formGate = new QaFormGate(
      () => this.forms(),
      (id) => ownership.rootOf(id),
      (id) =>
        this.userQuestions.list(id).length > 0 ||
        this.approvals.list(id).length > 0,
      (exec) =>
        this.getConfig().forms.enabled &&
        exec.agent !== undefined &&
        integrationQuestionPolicy.mode(exec.agent) !== "blocked" &&
        this.admission.knowsSession(String(exec.agent.session.id)),
      () =>
        this.getConfig().accounts.enabled &&
        this.ctx.get("fileUploads") !== undefined &&
        this.formAttachments.available(),
    );
    this.formGate.install(ctx);
    ctx.effect(
      () => () => {
        this.formGate.dispose();
        this.formService?.store.close();
      },
      "dsh-qa-surface.forms",
    );
    // The destructive tool of the QA catalog composes the same approval flow
    // around itself: registered without `prepend`, it sits inside the approval
    // gate and answers `ask` after matching a new direct user request,
    // so the interactive card parks it for the operator (or the blocked
    // configuration refuses it — nothing is deleted without a person).
    this.fileDeleteGate = new QaFileDeleteGate(ctx, ownership);
    this.approvals.install();
    this.userQuestions.install();
    this.fileDeleteGate.install();
    ctx.effect(
      () => installMarkdownEditFeedback(ctx, ownership),
      "dsh-qa-surface.markdown-edit-feedback",
    );
    const disposeFileWriteGate = installQaFileWriteGate(
      ctx,
      ownership,
      () => this.getConfig().tools.fileWritePolicy,
    );
    ctx.effect(() => disposeFileWriteGate, "dsh-qa-surface.file-write-gate");
    const disposeToolLoop = installQaToolLoop(
      ctx,
      (agent) => ownership.rootOf(String(agent.session.id)) !== undefined,
      { rules: () => this.getConfig().tools.loopRules },
    );
    ctx.effect(() => disposeToolLoop, "dsh-qa-surface.tool-loop");
    // A turn the Host ended with a provider failure is written to the plugin's
    // log with its code and the provider the request was routed to. The chat row
    // names the code only, and the durable journal that holds the rest is a zstd
    // archive, so without this line a stand that lost its adapters is diagnosed
    // by decoding frames. The ownership map is passed through rather than
    // reduced to a boolean: the record has to carry the chat an operator can
    // find in /qa, which for a turn that died inside a delegated expert is that
    // expert's root, not the expert's own id.
    const disposeTurnFailureLog = registerTurnFailureLog(
      ctx,
      this.logger,
      (sessionId) => ownership.rootOf(sessionId),
    );
    // The identity note and the provenance rule ride the conversation as
    // durable context messages, delegated experts included: the QA preset's
    // complete persona closes the system prompt to plugins, the conversation
    // stays open.
    this.notes = new QaPromptNotes(ctx, {
      codeSources: (sessionId) => this.getCodeSources(sessionId),
      config: () => this.getConfig(),
      accounts: () => this.accountRemotes.resolve(this.getConfig()),
      isQaSession: (sessionId) => this.admission.knowsSession(sessionId),
      logger: this.logger,
    });
    // The /qa route hands cookie-less browsers to the one-time host token
    // exchange; the proxy in the deploy kit does the same and either alone
    // suffices. Resolved lazily per navigation: a resolved token is cached for
    // the process, while a bridge that is not answerable yet is retried rather
    // than written off, so a request that races plugin init falls back to the
    // marker hand-off once and the next one installs the cookie.
    this.launchToken = makeLaunchTokenSource(
      () =>
        (ctx as unknown as { get(service: string): unknown }).get(
          "connection",
        ) as { authenticatedUrl?(baseUrl: string): string } | undefined,
      (message) => this.logger.warn("entry.token-bridge", { message }),
    );
    ctx.effect(
      () => () => this.integrationPrincipals.clear(),
      "dsh-qa-surface.integration-principals",
    );
    ctx.on(
      "agent/created",
      ({ agent }) => {
        const parent = this.answerReviewerParent(agent);
        if (parent === undefined) return;
        const tools = visibleToolDefinitions(
          agent.ctx.tools,
          qaAgentScope(agent),
        );
        this.admission.installReviewSkills(
          parent,
          agent,
          tools.map(({ name }) => name),
        );
      },
      { global: true },
    );
    ctx.effect(() => async () => this.logger.close(), "dsh-qa-surface.logger");
    ctx.effect(
      () => () => this.admission.dispose(),
      "dsh-qa-surface.lockdown-policies",
    );
    ctx.effect(
      () => () => this.approvals.dispose(),
      "dsh-qa-surface.approvals",
    );
    ctx.effect(
      () => () => this.fileDeleteGate.dispose(),
      "dsh-qa-surface.file-delete-gate",
    );
    ctx.effect(
      () => () => this.userQuestions.dispose(),
      "dsh-qa-surface.user-questions",
    );
    ctx.effect(
      () => () => this.provenance.dispose(),
      "dsh-qa-surface.provenance",
    );
    ctx.effect(() => () => this.notes.dispose(), "dsh-qa-surface.prompt-notes");
    ctx.effect(
      () => () => this.personalSkills.dispose(),
      "dsh-qa-surface.personal-skills",
    );
    ctx.effect(
      () => () => disposeTurnFailureLog(),
      "dsh-qa-surface.turn-failure-log",
    );
    this.warnDocumentsMoved();
    this.warnLegacySlashDefaults();
    // The QA tool catalog is attached per agent, never at boot: nothing here
    // reaches the model until a managed agent loads the activation skill.
    this.tools = new QaTools(ctx, {
      selectedSource: (agent) =>
        this.sourceTurns?.available(agent) ?? Promise.resolve(false),
      subagents: {
        ctx,
        runtime: () =>
          ctx.get("subagents") as
            import("./qa-tools/subagent-tools.js").QaSubagentsFace | undefined,
        policy: (agent) => {
          const root = ownership.rootOf(String(agent.session.id));
          if (root === undefined)
            throw new Error("An attested QA conversation is required.");
          return this.access.modelPolicyFor(root);
        },
      },
      codeSources: (exec) =>
        this.getCodeSources(
          exec?.agent?.session?.id === undefined
            ? undefined
            : String(exec.agent.session.id),
        ),
      codeReadRoots: () => this.getConfig().lockdown.sharedReadOnlyRoots,
      forms: this.formGate,
      formsEnabled: () => this.getConfig().forms.enabled,
      formProjection: (submission, sessionId) =>
        this.formAttachments.readable(submission, sessionId),
      logger: this.logger,
      dynamicActivation: this.getConfig().tools.dynamicActivation,
      activationSkill: this.getConfig().tools.activationSkill,
      activationMode: this.getConfig().tools.activationMode,
      activationPresets: this.getConfig().tools.activationPresets,
      // Settings can change without recreating the plugin. The catalog keeps
      // these readers so an already-activated tool uses the current corpus and
      // default edition rather than the boot-time snapshot.
      docsRoot: () => this.getConfig().tools.docsRoot,
      docsDefaultVersion: () => docsDefaultVersionOf(this.getConfig().tools),
    });
    ctx.effect(() => () => this.tools.dispose(), "dsh-qa-surface.qa-tools");
    const listenVolatile = ctx.on.bind(ctx) as unknown as (
      event: string,
      listener: () => void,
    ) => () => void;
    ctx.effect(
      () =>
        listenVolatile("loader/volatile-update", () => {
          this.admission.refreshDiscoveryMode();
          this.tools.refreshForms();
          if (!this.getConfig().forms.enabled) this.formGate.cancelAll();
        }),
      "dsh-qa-surface.form-policy",
    );
    // The root index gains one head script: non-loopback hostnames continue
    // into /qa, the loopback operator keeps the full harness UI. Not in the
    // kiosk composition: there the index itself is served under /qa, so the
    // script would meet its own target on every load and reload the page in
    // a loop, and the server policy already routes the site root into /qa.
    ctx.on("webserver/index-inject", (table) => {
      if (!qaKioskDeployment()) {
        const row = entryRedirectRow(this.getConfig());
        if (row !== undefined) table.push(row);
      }
      if (this.pwaPath !== undefined) {
        table.push(qaPwaBootstrapRow(this.pwaPath));
      }
    });
    // The settings namespace is this profile entry itself, and every Config
    // field is volatile: there is no section left to install. The browser half
    // registers the card that edits this entry, so the Host's generated page is
    // switched off here — one page for these settings, drawn by the card.
    ctx.inject(["settings"], (settingsCtx) =>
      settingsCtx.effect(() =>
        settingsCtx.settings.configure({ auto: false }, ctx.fiber),
      ),
    );
    // A write to the namespace lands in the volatile references; this is the
    // signal that the parts of the plugin which are not read-per-operation (the
    // registered routes, the one-time configuration warnings) need re-running.
    ctx.effect(
      () =>
        ctx.on("settings/document-updated", (namespace) => {
          if (String(namespace) !== QA_SURFACE_SETTINGS_NAMESPACE) return;
          const config = this.getConfig();
          this.refreshRoute();
          this.refreshPwaRoute();
          this.refreshIntegrationRoutes();
          this.refreshOidcRoute();
          this.warnDocumentsMoved();
          this.warnLegacySlashDefaults();
          this.logger.info("config.updated", {
            enabled: config.enabled,
            route: config.route.path,
            sessionPolicy: config.session.policy,
          });
        }),
      "dsh-qa-surface.config-changed",
    );
    ctx.inject(["webServer"], (webContext) => {
      this.webServer = webContext.webServer;
      this.refreshRoute();
      this.refreshPwaRoute();
      this.refreshIntegrationRoutes();
      this.refreshOidcRoute();
      webContext.effect(
        () => () => {
          this.disposeRoute?.();
          this.disposeRoute = undefined;
          this.routeKey = undefined;
          this.disposePwaRoute?.();
          this.disposePwaRoute = undefined;
          this.pwaPath = undefined;
          this.disposeIntegrationRoutes?.();
          this.disposeOidcRoute?.();
          this.disposeOidcRoute = undefined;
          this.oidcRouteKey = undefined;
          this.oidc.clear();
          this.disposeIntegrationRoutes = undefined;
          this.integrationRouteKey = undefined;
          this.webServer = undefined;
        },
        "dsh-qa-surface.navigation-route",
      );
    });
    const ready = this.getConfig();
    this.logger.info("plugin.ready", {
      enabled: ready.enabled,
      route: ready.route.path,
      sessionPolicy: ready.session.policy,
      // What the two parked-interaction seams resolve to on this deployment:
      // the attestation path warns per session when the question seam and the
      // tool policy disagree, and this is the config they are read against.
      approvals: ready.interaction.approvals,
      questions: ready.interaction.questions,
    });
  }

  /** The quality store, opening its file the first time anyone needs it. */
  private quality(): QaQualityStore {
    this.qualityStore ??= new QaQualityStore();
    return this.qualityStore;
  }

  private maintenance(): QaMaintenanceStore {
    return (this.maintenanceStore ??= new QaMaintenanceStore(
      path.join(path.dirname(defaultAccountsFilePath()), "qa-maintenance.db"),
    ));
  }

  /**
   * The standing scope of the preset QA chats run under, so an administrator's
   * capability catalog is read the way a chat reads it. Everything a preset
   * mounts — its skill catalog, its tool family — is registered in that scope,
   * and a global-only read showed the operator an almost empty page. Resolving
   * the preset composes it but starts no agent, no session and no turn;
   * without a pinned preset there is nothing to borrow, and the read stays
   * global.
   *
   * The registry answers with a lease on one preset revision, so the scope is
   * handed to the caller that reads with it and released when that read ends.
   */
  private async qaPresetScope(): Promise<QaPresetScopeLease | undefined> {
    const preset = this.getConfig().session.agentPreset;
    if (preset === null || preset === undefined) return undefined;
    const lease: { key: ScopeKey } =
      await this.ctx.agentPresets.acquireScope(preset);
    return { key: lease.key, release: () => releaseScopeLease(lease) };
  }

  /**
   * Drop what the quality layer kept about chats that no longer exist in the
   * Harness. The ownership sweep calls this with the ids it reclaimed: the
   * record it removes is one thing the deployment held about a chat, and
   * ratings, reviews and queue entries are the rest. Failure is logged and
   * swallowed — housekeeping runs inside a review read, and a store that
   * cannot be opened must not fail the page that triggered it.
   */
  private dropVanishedChats(sessionIds: readonly string[]): void {
    for (const id of sessionIds) {
      this.formGate?.cancel(id);
      this.formService?.store.cancelSession(id);
    }
    try {
      const rows = this.quality().dropConversations(sessionIds);
      this.logger.info("quality.vanished-conversations-dropped", {
        conversations: sessionIds.length,
        rows,
        sessionIds: sessionIds.slice(0, 20),
      });
    } catch (error) {
      this.logger.error("quality.vanished-conversations-drop-failed", {
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /** Resolve browser authentication to the caller only; never accepts an id. */
  principalForToken(token: string): QaPrincipal | undefined {
    const accounts = this.accountRemotes.resolve(this.getConfig());
    if (accounts === undefined) return undefined;
    const result = accounts.whoami(token);
    return result.authenticated ? { userId: result.user.id } : undefined;
  }

  /** Resolve only a directly QA-owned root session; delegated children fail closed. */
  principalForSession(sessionId: string): QaPrincipal | undefined {
    if (this.chatTurnGuard.collaborative(sessionId)) return undefined;
    const accounts = this.accountRemotes.resolve(this.getConfig());
    if (accounts === undefined) return undefined;
    const userId = accounts.ownerIdOf(sessionId);
    if (userId === undefined || accounts.identityOf(userId) === undefined) {
      return undefined;
    }
    return this.integrationPrincipals.resolve(sessionId, userId);
  }

  /** Scoped tool variants use the role's live grants when preparing a model step. */
  toolAllowedForAgent(agent: Agent, name: string): boolean | undefined {
    return this.admission.toolAllowedForAgent(agent, name);
  }

  /** The native descriptor and private capture identify a host-started answer review. */
  private answerReviewerParent(reviewer: Agent): Agent | undefined {
    const header = reviewer.session.header;
    if (header.origin !== "subagent" || header.parentSession === undefined)
      return undefined;
    const events: readonly { type: string; data?: unknown }[] =
      reviewer.session.snapshotEvents();
    const descriptor = events.find(
      ({ type }) => type === "subagent/descriptor",
    );
    if (
      (descriptor?.data as { label?: unknown } | undefined)?.label !==
      "domain-expert:answer-reviewer"
    )
      return undefined;
    const name = "structured_output";
    const definition = visibleToolDefinition(
      this.ctx.tools,
      name,
      qaAgentScope(reviewer),
    );
    if (
      definition === undefined ||
      !isDelegatedStructuredResult(this.ctx, {
        agent: reviewer,
        definition,
        name,
      })
    )
      return undefined;
    const parent = this.ctx.agents.get(header.parentSession);
    return parent !== undefined &&
      !qaDelegatedHeader(parent.session.header) &&
      this.principalForSession(String(parent.session.id)) !== undefined
      ? parent
      : undefined;
  }

  /** Integration tools opt in per validated read; regular child sessions stay unbound. */
  reviewerSourceForTool(sessionId: string, tool: string): string | undefined {
    const reviewer = this.ctx.agents.get(SessionId(sessionId));
    const parent =
      reviewer === undefined ? undefined : this.answerReviewerParent(reviewer);
    return parent !== undefined &&
      this.admission.reviewToolAllowed(parent, tool)
      ? String(parent.session.id)
      : undefined;
  }

  /** Shared credentials use the current role assignment even in an older chat. */
  serviceCredentialRoleForSession(sessionId: string): string | undefined {
    const principal = this.principalForSession(sessionId);
    const accounts = this.accountRemotes.resolve(this.getConfig());
    if (principal === undefined || accounts === undefined) return undefined;
    const record = accounts.sessionAccess(sessionId);
    const role = record?.subroleId;
    if (role === undefined || record?.adminPreview === true) return undefined;
    const assigned = accounts.accessOf(principal.userId)?.allowedSubroles;
    return assigned?.includes(role) &&
      this.access.roles
        .snapshot()
        .subroles.some((entry) => entry.id === role && entry.enabled)
      ? role
      : undefined;
  }

  /** Admit tools that independently enforce the same QA principal boundary. */
  registerPrincipalScopedTools(names: readonly string[]): () => void {
    return this.admission.registerPrincipalScopedTools(names);
  }

  /** Host-only handoff from the authenticated file downloader. */
  admitDownloadedFile(sessionId: string, file: string): string | undefined {
    return this.admission.grantAttachmentFile(sessionId, file);
  }

  /**
   * The provider and model the QA policy fixes for one chat, for a plugin that
   * launches work out of it.
   *
   * A delegated run composes its model from its own profile, and a profile that
   * names nothing inherits the parent — which used to mean the model some
   * visitor had picked. This answers with the pair the role was given instead,
   * so a delegation follows the policy of the chat it serves rather than the
   * selection made inside it. `undefined` is the deployment naming no pair at
   * all, which leaves the caller's own configuration in force.
   *
   * @param sessionId - the chat the work is delegated from.
   */
  modelPolicyForSession(sessionId: string): QaModelPair | undefined {
    return this.access.modelPolicyFor(sessionId).pair;
  }

  /** In-process only. The browser can answer a pending request, never create one. */
  confirmExpertModelSwitch(
    request: QaExpertModelApproval,
  ): Promise<boolean | undefined> {
    return this.approvals.confirmExpertModelSwitch(request, (sessionId) =>
      assertUserModelSelection(
        this.ctx,
        () => this.access.modelPolicyFor(sessionId),
        request.to,
      ),
    );
  }

  /** Shared source catalogue consumed by preset-mounted Git tools at call time. */
  getCodeSources(sessionId?: string): ResolvedQaSurfaceConfig["codeSources"] {
    return sessionId === undefined
      ? this.getConfig().codeSources
      : this.codeSourceStore().catalog(sessionId);
  }

  getSelectedCodeSource(sessionId: string): string | null {
    return this.codeSourceStore().selected(sessionId);
  }

  @Remote("chatCodeSources")
  async chatCodeSources(
    token: string,
    sessionId: string,
  ): Promise<QaChatCodeSources> {
    const finish = await this.admitChatRead(token, sessionId);
    let owner = true;
    try {
      this.requireChatOwner(token, sessionId);
    } catch {
      owner = false;
    }
    finish();
    return this.codeSourceStore().view(sessionId, owner);
  }

  @Remote("chatSelectCodeSource")
  async chatSelectCodeSource(
    token: string,
    sessionId: string,
    source: string | null,
  ): Promise<QaChatCodeSources> {
    const finish = await this.admitChatRead(token, sessionId);
    this.requireChatOwner(token, sessionId);
    finish();
    return this.codeSourceStore().select(sessionId, source);
  }

  getConfig(): ResolvedQaSurfaceConfig {
    return resolveConfig(this.source());
  }

  /**
   * Ownership plus the role's user-skill grant for one slash read.
   *
   * Ownership comes first and for the same reason the rest of the plugin does
   * it: a catalog names the skills a chat can reach, and a foreign browser has
   * no business enumerating that. With accounts off there is no identity to
   * check and the deployment's lockdown is the boundary, exactly as it is for
   * every other remote.
   *
   * The grant is {@link userInvocableSkillNames} — the one list the typed
   * gesture is admitted or refused by — for every chat that has a role, woken
   * or not: the palette a visitor sees before the chat runs is narrowed by that
   * same rule, so it can neither offer a name the line would refuse nor hide
   * one it would accept. `undefined` is answered only where the deployment has
   * no roles to consult at all.
   */
  private async slashSessionGrant(
    token: string,
    sessionId: string,
    agent: unknown,
  ): Promise<readonly string[] | undefined> {
    const accounts = this.accountRemotes.resolve(this.getConfig());
    if (accounts === undefined) return undefined;
    if (agent === undefined) {
      // A cold chat has no capability snapshot to read, but it still has an
      // owner and a role, and both are what the catalog read must respect.
      const policy = await this.accountRemotes.runAsync(
        () => this.access.policyForColdSession(token, sessionId),
        sessionId,
      );
      return userInvocableSkillNames(policy);
    }
    const resolved = await this.access.policyForSession(
      token,
      sessionId,
      agent as Agent,
    );
    if (resolved === undefined) return undefined;
    return userInvocableSkillNames(resolved.policy);
  }

  /**
   * Self-service signup; the first account ever created becomes admin. The
   * display name derives from the email: the generated client enforces exact
   * wire arity, so an optional name parameter would still be required.
   */
  @Remote("accountsRegister")
  accountsRegister(email: string, password: string): QaAccountSession {
    return this.accountRemotes.register(email, password);
  }

  @Remote("accountsLogin")
  accountsLogin(email: string, password: string): QaAccountSession {
    return this.accountRemotes.login(email, password);
  }

  @Remote("accountsOidcStart")
  accountsOidcStart(): Promise<import("./types.js").QaOidcStart> {
    if (!this.disposeOidcRoute) return Promise.reject(oidcRefusal());
    return this.oidc.start();
  }

  @Remote("accountsOidcSilentStart")
  accountsOidcSilentStart(
    token: string,
  ): Promise<import("./types.js").QaOidcStart> {
    if (!this.disposeOidcRoute) return Promise.reject(oidcRefusal());
    return this.oidc.startSilent(token);
  }

  @Remote("accountsOidcRefresh")
  accountsOidcRefresh(token: string): Promise<QaAccountSession> {
    return this.oidc.refresh(token);
  }

  @Remote("accountsOidcComplete")
  accountsOidcComplete(
    handoff: string,
    completionKey: string,
  ): QaAccountSession {
    return this.oidc.complete(handoff, completionKey);
  }

  @Remote("accountsOidcLogout")
  accountsOidcLogout(token: string): Promise<string | null> {
    return this.oidc.logout(token);
  }

  /** Identity probe; safe to call with an empty or expired token. */
  @Remote("accountsChangePassword")
  accountsChangePassword(
    token: string,
    currentPassword: string,
    nextPassword: string,
  ): QaAccountSession {
    return this.accountRemotes.changePassword(
      token,
      currentPassword,
      nextPassword,
    );
  }

  /**
   * The sign-in screen's "забыли пароль?" path. It answers the same way for
   * every address: whether an account exists is not something this endpoint
   * tells a caller.
   */
  @Remote("accountsRequestPasswordReset")
  accountsRequestPasswordReset(email: string): { readonly accepted: true } {
    this.accountRemotes.requestPasswordReset(email);
    return { accepted: true };
  }

  @Remote("accountsWhoami")
  accountsWhoami(token: string): QaWhoamiResult {
    return this.accountRemotes.whoami(token);
  }

  /**
   * Migrate a browser's local chat index into server-side ownership. The
   * access service owns the filter: a delegated session in that index is not a
   * chat and is never claimed.
   */
  @Remote("accountsClaimSessions")
  accountsClaimSessions(
    token: string,
    sessionIds: readonly string[],
  ): QaClaimResult {
    return this.accountRemotes.run(() =>
      this.access.claimSessions(token, sessionIds),
    );
  }

  /** The token user's owned session ids; the sidebar list authority. */
  @Remote("accountsOwnedSessions")
  accountsOwnedSessions(token: string): QaOwnedSessionsResult {
    return this.accountRemotes.ownedSessions(token);
  }

  /**
   * Every chat-ownership entry with owner display names; the cross-user view
   * admin browsers group the sidebar by. Ordinary accounts are refused with
   * the dedicated reason, anonymous ones with auth-required.
   */
  @Remote("accountsListOwnership")
  accountsListOwnership(token: string): {
    readonly entries: readonly QaOwnershipEntry[];
  } {
    return this.accountRemotes.listOwnership(token);
  }

  /**
   * Replace the caller's own self-declared profile. The token is the only
   * identity the wire carries: a browser can never name a profile but its own,
   * and the deployment's declared fields and length limits are enforced in the
   * store before anything is written.
   */
  @Remote("accountsUpdateProfile")
  accountsUpdateProfile(
    token: string,
    input: QaAccountProfileInput,
  ): QaAccountUserPublic {
    return this.accountRemotes.updateProfile(token, input);
  }

  /**
   * Replace the caller's own starter buttons. Same self-service contract as
   * the profile write: the token names the only editable account, and the
   * deployment's limits are enforced in the store before anything is written.
   */
  @Remote("accountsUpdateStarters")
  accountsUpdateStarters(
    token: string,
    input: QaAccountStartersInput,
  ): QaAccountUserPublic {
    return this.accountRemotes.updateStarters(token, input);
  }

  /**
   * Replace the caller's own notification channels. The account the token
   * authenticates is the only one editable, and the answer is the whole public
   * record, so the settings form re-reads what the stand now holds rather than
   * what it meant to send.
   */
  @Remote("accountsUpdateNotifications")
  accountsUpdateNotifications(
    token: string,
    input: QaAccountNotificationsInput,
  ): QaAccountUserPublic {
    return this.accountRemotes.updateNotifications(token, input);
  }

  /**
   * The caller's own integration tokens. The list is the account's own: the
   * token names it, and a secret is never part of a summary, so reading this
   * cannot repeat a credential that was already handed over.
   */
  @Remote("accountsListServiceTokens")
  accountsListServiceTokens(token: string): {
    readonly tokens: readonly QaServiceTokenSummary[];
  } {
    return this.accountRemotes.listServiceTokens(token);
  }

  /**
   * Mint one integration token for the caller. The answer carries the
   * plaintext exactly once — nothing stores it, so nothing can repeat it — and
   * the account is always the authenticated one: there is no owner field on
   * the wire.
   */
  @Remote("accountsCreateServiceToken")
  accountsCreateServiceToken(
    token: string,
    input: QaServiceTokenCreateInput,
  ): QaIssuedServiceToken {
    return this.accountRemotes.createServiceToken(token, input);
  }

  /**
   * Revoke one of the caller's own integration tokens. This is the immediate
   * kill switch the profile page offers: the next request that presents the
   * credential is refused, without waiting for its expiry.
   */
  @Remote("accountsRevokeServiceToken")
  accountsRevokeServiceToken(
    token: string,
    tokenId: string,
  ): { readonly revoked: boolean } {
    return this.accountRemotes.revokeServiceToken(token, tokenId);
  }

  @Remote("accountsSetServiceTokenClarifications")
  accountsSetServiceTokenClarifications(
    token: string,
    tokenId: string,
    allowed: boolean,
  ): { readonly updated: boolean } {
    return this.accountRemotes.setServiceTokenClarifications(
      token,
      tokenId,
      allowed,
    );
  }

  @Remote("accountsSetServiceTokenHistoryFolder")
  accountsSetServiceTokenHistoryFolder(
    token: string,
    tokenId: string,
    folder: QaHistoryFolderTarget | null,
  ): { readonly updated: boolean } {
    return this.accountRemotes.setServiceTokenHistoryFolder(
      token,
      tokenId,
      folder,
    );
  }

  /**
   * Serve the effective QA configuration to the browser. The DSH gateway pins
   * settings RPCs to loopback, so a browser served over the LAN always sees
   * the settings namespace as unavailable; this method is the config channel
   * such a browser falls back to. It is read-only projection — the admission
   * boundary stays in {@link secureSession}.
   */
  @Remote("describe")
  describe(): ResolvedQaSurfaceConfig {
    return this.getConfig();
  }

  /**
   * Report server admission. Global reads expose counts only; a chat's FIFO
   * position requires that account's current read access to the chat. The
   * scheduler gates every root turn, including native and integration sends.
   *
   * Both arguments are part of the wire contract: the gateway client counts
   * declared parameters rather than TypeScript optionals, so a call that omits
   * them is refused on the browser before the Host ever sees it. An empty
   * session id is the global read — the shape every initial send asks for,
   * while its draft chat has no session to name yet.
   */
  @Remote("queueStatus")
  queueStatus(token: string, sessionId: string): QaQueueStatus {
    const requested = sessionId === "" ? undefined : sessionId;
    if (requested !== undefined && this.getConfig().accounts.enabled) {
      this.sharing().access(token, requested);
    }
    return this.requestScheduler.status(
      requested,
      this.queueCeiling(token, requested),
    );
  }

  /**
   * The ceiling this read answers against: the chat's own account chain when
   * the read names a chat, the caller's account chain when it does not (the
   * pre-send check carries a token but no chat yet), and the deployment's
   * number whenever accounts are off or nobody matches. `undefined` is the
   * scheduler's signal to fall back to that number, so the branch is a value
   * rather than a flag.
   */
  private queueCeiling(
    token: string,
    sessionId: string | undefined,
  ): number | undefined {
    const config = this.getConfig();
    if (!config.accounts.enabled) return undefined;
    const accounts = this.accountRemotes.resolve(config);
    if (accounts === undefined) return undefined;
    if (sessionId !== undefined) {
      return accounts.ownerIdOf(sessionId) === undefined
        ? undefined
        : this.access.queueSlotsFor(sessionId);
    }
    try {
      return this.access.queueSlotsForUser(accounts.currentUser(token).id);
    } catch {
      // An anonymous or stale browser still deserves the deployment's numbers:
      // the read is advisory, and the browser holds its question back on its
      // own only for a ceiling it can actually name.
      return undefined;
    }
  }

  /**
   * The ceiling override one arriving turn fills against, or `undefined` when
   * the deployment default governs it: without accounts every turn shares the
   * one number, and an unowned session (an integration or an admin preview)
   * stays in that shared pool whatever its role might say.
   */
  private queueSlotsOverride(agent: Agent): number | undefined {
    const config = this.getConfig();
    if (!config.accounts.enabled) return undefined;
    const sessionId = String(agent.session.id);
    if (sessionId === "") return undefined;
    const accounts = this.accountRemotes.resolve(config);
    if (accounts === undefined || accounts.ownerIdOf(sessionId) === undefined) {
      return undefined;
    }
    return this.access.queueSlotsFor(sessionId);
  }

  /**
   * Create a QA session from Host-owned inputs. With account workspaces on,
   * cwd is `<configured workspace>/.qa-users/<account UUID>` and the child is
   * intentionally not registered or attached as another DSH workspace.
   */
  @Remote("createSession")
  async createSession(
    token: string,
    subroleId: string | null,
    adminPreview: boolean,
  ): Promise<string> {
    const config = this.getConfig();
    const accounts = this.accountRemotes.resolve(config);
    return createQaSession({
      ctx: this.ctx,
      config,
      logger: this.logger,
      sessionFiles: createSessionEraser(),
      reserve: (id) =>
        accounts === undefined
          ? undefined
          : this.accountRemotes.run(() =>
              this.access.reserveSession(token, id, subroleId, adminPreview),
            ),
      release: (owner, id) => accounts?.releaseSessionReservation(owner, id),
      modelPolicy: (id) => this.access.modelPolicyFor(id),
      preflight: () => this.admission.preflightDeployment(),
      admit: (id) => this.admission.secureSession(token, id),
      attest: (id, owner) =>
        this.integrationPrincipals.attest(id, owner, accounts?.ownerIdOf(id)),
      reject: (id) => {
        this.integrationPrincipals.attest(id, undefined, undefined);
        this.admission.rejectSession(id);
      },
      forget: (id) => this.admission.forgetRejectedSession(id),
    });
  }

  /** Create an independently admitted ordinary branch of the caller's own chat. */
  @Remote("forkSession")
  async forkSession(
    token: string,
    sourceId: string,
    answerSeq: number,
  ): Promise<string> {
    return this.accountRemotes.runAsync(
      () =>
        forkQaSession(
          {
            ctx: this.ctx,
            config: this.getConfig(),
            accounts: this.accountRemotes.resolve(this.getConfig()),
            access: this.access,
            admission: this.admission,
            principals: this.integrationPrincipals,
            provenance: this.provenance,
            sessionFiles: createSessionEraser(),
            logger: this.logger,
          },
          token,
          sourceId,
          answerSeq,
        ),
      sourceId,
    );
  }

  /** The selector model for the signed-in user; admin grants are irrelevant. */
  @Remote("accessCurrent")
  accessCurrent(token: string): QaCurrentAccess {
    return this.accountRemotes.run(() => this.access.current(token));
  }

  /** The immutable role pinned to an existing session. */
  @Remote("accessSession")
  accessSession(token: string, sessionId: string): QaSessionAccess {
    return this.accountRemotes.run(
      () => this.access.session(token, sessionId),
      sessionId,
    );
  }

  /** Complete administrator projection; authorization is checked before discovery. */
  @Remote("accessAdminSnapshot")
  async accessAdminSnapshot(token: string): Promise<QaAccessAdminSnapshot> {
    try {
      return await this.access.adminSnapshot(token);
    } catch (error) {
      return this.accountRemotes.run(() => {
        throw error;
      });
    }
  }

  @Remote("accessCreateSubrole")
  async accessCreateSubrole(
    token: string,
    input: QaSubrole,
  ): Promise<QaSubrole> {
    return await this.accountRemotes.runAsync(() =>
      this.access.createSubrole(token, input),
    );
  }

  @Remote("accessUpdateSubrole")
  async accessUpdateSubrole(
    token: string,
    id: string,
    input: QaSubrole,
  ): Promise<QaSubrole> {
    return await this.accountRemotes.runAsync(() =>
      this.access.updateSubrole(token, id, input),
    );
  }

  /** The pairs this Host can serve, for the surface that writes a policy. */
  @Remote("accessModelCatalog")
  async accessModelCatalog(
    token: string,
  ): Promise<readonly QaModelCatalogEntry[]> {
    return await this.accountRemotes.runAsync(() =>
      this.access.modelCatalog(token),
    );
  }

  @Remote("accessUserModels")
  async accessUserModels(
    token: string,
    sessionId: string | null,
    subroleId: string | null,
    adminPreview: boolean,
  ): Promise<QaModelOptions> {
    if (sessionId !== null) this.requireChatOwner(token, sessionId);
    return this.accountRemotes.runAsync(() =>
      userModelOptions(
        this.ctx,
        this.access,
        token,
        sessionId,
        subroleId,
        adminPreview,
      ),
    );
  }

  @Remote("accessDeleteSubrole")
  accessDeleteSubrole(
    token: string,
    id: string,
    replacementId: string | null,
  ): { readonly deleted: boolean } {
    return this.accountRemotes.run(() => {
      this.access.deleteSubrole(token, id, replacementId);
      return { deleted: true };
    });
  }

  @Remote("accessUpdateCommon")
  accessUpdateCommon(
    token: string,
    input: QaCapabilitySelection,
  ): QaCapabilitySelection {
    return this.accountRemotes.run(() =>
      this.access.updateCommon(token, input),
    );
  }

  @Remote("accessUpdateAssignment")
  async accessUpdateAssignment(
    token: string,
    userId: string,
    input: QaUserAccess,
  ): Promise<QaUserAccess> {
    return await this.accountRemotes.runAsync(() =>
      this.access.updateAssignment(token, userId, input),
    );
  }

  /** Layer one administrator assignment over what a SKILL.md declares. */
  @Remote("accessUpdateSkillOverride")
  accessUpdateSkillOverride(
    token: string,
    input: QaSkillAssignmentOverride,
  ): readonly QaSkillAssignmentOverride[] {
    return this.accountRemotes.run(() =>
      this.access.updateSkillOverride(token, input),
    );
  }

  /** What each skill activation actually granted in this session. */
  @Remote("accessSkillActivations")
  accessSkillActivations(
    token: string,
    sessionId: string,
  ): readonly QaSkillActivationRecord[] {
    return this.accountRemotes.run(
      () => this.access.skillActivations(token, sessionId),
      sessionId,
    );
  }

  // ---------------------------------------------------------------------------
  // Administrative console. Every method names its permission inside the
  // service; the wire carries a token and never an identity.
  // ---------------------------------------------------------------------------

  /**
   * The skill catalog of one scope: the deployment's shared skills, or the
   * personal skills of the account the scope names. Reading another account's
   * skills is an administrative act, so it needs `skills.manage`.
   */
  @Remote("adminSkills")
  adminSkills(
    token: string,
    scope: QaAdminSkillScope,
  ): Promise<QaAdminSkillsView> {
    return this.accountRemotes.runAsync(() => this.admin.skills(token, scope));
  }

  /** One skill file with the body, revision and administrator mark. */
  @Remote("adminSkill")
  adminSkill(
    token: string,
    scope: QaAdminSkillScope,
    name: string,
  ): Promise<QaSkillDocument> {
    return this.accountRemotes.runAsync(() =>
      this.admin.skill(token, scope, name),
    );
  }

  /**
   * Create (`name` null) or replace one skill in place. The write is recorded
   * as this administrator's, and the owner sees that it was.
   */
  @Remote("adminSkillSave")
  adminSkillSave(
    token: string,
    scope: QaAdminSkillScope,
    name: string | null,
    input: QaSkillDraftInput,
  ): Promise<QaSkillDocument> {
    return this.accountRemotes.runAsync(() =>
      this.admin.saveSkill(token, scope, name, input),
    );
  }

  /** Remove one skill into the trash beside its own skills root. */
  @Remote("adminSkillDelete")
  adminSkillDelete(
    token: string,
    scope: QaAdminSkillScope,
    name: string,
    expectedRevision: string | null,
  ): Promise<QaSkillRemoval> {
    return this.accountRemotes.runAsync(() =>
      this.admin.removeSkill(token, scope, name, expectedRevision),
    );
  }

  /** The file a save would write, plus every diagnostic for the draft. */
  @Remote("adminSkillValidate")
  adminSkillValidate(
    token: string,
    scope: QaAdminSkillScope,
    name: string | null,
    input: QaSkillDraftInput,
  ): Promise<QaSkillValidation> {
    return this.accountRemotes.runAsync(() =>
      this.admin.validateSkill(token, scope, name, input),
    );
  }

  /** The tool catalog the picker offers for one scope. */
  @Remote("adminSkillTools")
  async adminSkillTools(
    token: string,
    scope: QaAdminSkillScope,
  ): Promise<{ readonly tools: readonly QaSkillToolDescriptor[] }> {
    const tools = await this.accountRemotes.runAsync(() =>
      this.admin.skillTools(token, scope),
    );
    return { tools };
  }

  // ---------------------------------------------------------------------------
  // Expert memory
  // ---------------------------------------------------------------------------

  /**
   * Which experts hold memory, and how much.
   *
   * Reads the domain-experts service on the host plane rather than its remotes:
   * those answer a trusted in-Harness caller and check no token, while this
   * console answers a browser, so the permission check lives here.
   */
  @Remote("adminMemoryScopes")
  adminMemoryScopes(token: string): Promise<readonly QaExpertMemoryScope[]> {
    return this.accountRemotes.runAsync(() => this.admin.memoryScopes(token));
  }

  /** One page of one namespace, newest first, with the filter's match count. */
  @Remote("adminMemoryRecords")
  adminMemoryRecords(
    token: string,
    namespace: string,
    query: string,
    limit: number | null,
    offset: number,
  ): Promise<QaExpertMemoryPage> {
    return this.accountRemotes.runAsync(() =>
      this.admin.memoryRecords(token, namespace, query, limit, offset),
    );
  }

  /** Rewrite one remembered line; the audit trail keeps both images. */
  @Remote("adminMemoryCorrect")
  adminMemoryCorrect(
    token: string,
    namespace: string,
    key: string,
    draft: QaExpertMemoryDraft,
  ): Promise<QaExpertMemoryRecord> {
    return this.accountRemotes.runAsync(() =>
      this.admin.correctMemory(token, namespace, key, draft),
    );
  }

  /** Copy one reviewed account note into its expert's common memory. */
  @Remote("adminMemoryPublish")
  adminMemoryPublish(
    token: string,
    namespace: string,
    key: string,
    draft: QaExpertMemoryPublicationDraft,
  ): Promise<QaExpertMemoryRecord> {
    return this.accountRemotes.runAsync(() =>
      this.admin.publishMemory(token, namespace, key, draft),
    );
  }

  /** Drop one or several remembered lines of one namespace. */
  @Remote("adminMemoryForget")
  adminMemoryForget(
    token: string,
    namespace: string,
    keys: readonly string[],
  ): Promise<number> {
    return this.accountRemotes.runAsync(() =>
      this.admin.forgetMemory(token, namespace, keys),
    );
  }

  /**
   * Empty one namespace, confirming the count the operator was shown.
   *
   * The check is the console's, not the store's: what the operator clicked was
   * a number on a screen, and memory an expert wrote in the meantime is not
   * memory they agreed to erase.
   */
  @Remote("adminMemoryWipe")
  adminMemoryWipe(
    token: string,
    namespace: string,
    expectedRecords: number | null,
  ): Promise<number> {
    return this.accountRemotes.runAsync(() =>
      this.admin.wipeMemory(token, namespace, expectedRecords),
    );
  }

  @Remote("maintenanceNotices")
  maintenanceNotices(
    token: string,
    signal: AbortSignal,
  ): readonly QaMaintenanceNotice[] {
    signal.throwIfAborted();
    return this.accountRemotes.run(() => {
      const config = this.getConfig();
      if (config.accounts.enabled) {
        const accounts = this.accountRemotes.resolve(config);
        if (accounts === undefined)
          throw new QaAccountsError(
            "auth-required",
            "QA accounts are unavailable.",
          );
        accounts.currentUser(token);
      }
      return this.maintenance().notices();
    });
  }

  @Remote("adminMaintenanceWindows")
  adminMaintenanceWindows(
    token: string,
    signal: AbortSignal,
  ): readonly QaMaintenanceWindow[] {
    signal.throwIfAborted();
    return this.accountRemotes.run(() => this.admin.maintenanceWindows(token));
  }

  @Remote("adminMaintenanceSave")
  adminMaintenanceSave(
    token: string,
    id: string,
    revision: number | null,
    input: QaMaintenanceInput,
  ): boolean {
    return this.accountRemotes.run(() => {
      this.admin.saveMaintenance(token, id, revision, input);
      return true;
    });
  }

  @Remote("adminMaintenanceCancel")
  adminMaintenanceCancel(token: string, id: string, revision: number): boolean {
    return this.accountRemotes.run(() => {
      this.admin.cancelMaintenance(token, id, revision);
      return true;
    });
  }

  /**
   * Counters, attention lines and the newest quality signals.
   *
   * The Host hands the last parameter its cancellation: this call reads the
   * newest conversation logs of the deployment, which on a real store is minutes
   * of work, and a reviewer who leaves the page while it runs must not leave it
   * running — every other administrative call waits behind it.
   */
  @Remote("adminOverview")
  adminOverview(token: string, signal: AbortSignal): Promise<QaAdminOverview> {
    return this.accountRemotes.runAsync(() =>
      this.admin.overview(token, signal),
    );
  }

  @Remote("adminUsers")
  adminUsers(
    token: string,
    query: QaUserQuery,
    cursor: string | null,
    limit: number | null,
  ): Promise<QaAdminPage<QaAdminUserRow>> {
    return this.accountRemotes.runAsync(() =>
      this.admin.users(token, query, cursor ?? undefined, limit ?? undefined),
    );
  }

  @Remote("adminUser")
  adminUser(token: string, userId: string): Promise<QaAdminUserDetail> {
    return this.accountRemotes.runAsync(() => this.admin.user(token, userId));
  }

  /** Authorization role, status and subrole assignment of one account. */
  @Remote("adminUpdateUser")
  adminUpdateUser(
    token: string,
    userId: string,
    update: QaAdminUserUpdate,
  ): Promise<QaAdminUserDetail> {
    return this.accountRemotes.runAsync(() =>
      this.admin.updateUser(token, userId, update),
    );
  }

  @Remote("adminDeleteUser")
  adminDeleteUser(
    token: string,
    userId: string,
    deleteConversations: boolean,
    expectedConversations: number,
  ): Promise<number> {
    return this.accountRemotes.runAsync(() =>
      this.admin.deleteUser(
        token,
        userId,
        deleteConversations,
        expectedConversations,
      ),
    );
  }

  @Remote("adminPasswordResetRequests")
  adminPasswordResetRequests(
    token: string,
  ): Promise<readonly QaPasswordResetRequest[]> {
    return this.accountRemotes.runAsync(() =>
      this.admin.passwordResetRequests(token),
    );
  }

  @Remote("adminResetPassword")
  adminResetPassword(
    token: string,
    userId: string,
    password: string,
  ): Promise<QaAdminUserDetail> {
    return this.accountRemotes.runAsync(() =>
      this.admin.resetUserPassword(token, userId, password),
    );
  }

  @Remote("adminConversations")
  adminConversations(
    token: string,
    query: QaConversationQuery,
    cursor: string | null,
    limit: number | null,
    signal: AbortSignal,
  ): Promise<QaAdminPage<QaConversationSummary>> {
    return this.accountRemotes.runAsync(() =>
      this.admin.conversations(
        token,
        query,
        cursor ?? undefined,
        limit ?? undefined,
        signal,
      ),
    );
  }

  /** One conversation with its messages, tool calls and review state. */
  @Remote("adminConversation")
  adminConversation(
    token: string,
    conversationId: string,
  ): Promise<QaConversationDetail> {
    return this.accountRemotes.runAsync(() =>
      this.admin.conversation(token, conversationId),
    );
  }

  /**
   * Remove one conversation from the deployment. Admin-only, audited, and the
   * only path that deletes what a person wrote — the sidebar's own delete
   * stays what it always was, a per-browser row.
   */
  @Remote("adminDeleteConversation")
  adminDeleteConversation(
    token: string,
    conversationId: string,
  ): Promise<QaConversationDeletion> {
    return this.accountRemotes.runAsync(() =>
      this.admin.deleteConversation(token, conversationId),
    );
  }

  @Remote("adminFeedback")
  adminFeedback(
    token: string,
    query: QaFeedbackQuery,
    cursor: string | null,
    limit: number | null,
  ): Promise<QaAdminPage<QaFeedbackRow>> {
    return this.accountRemotes.runAsync(() =>
      this.admin.feedback(
        token,
        query,
        cursor ?? undefined,
        limit ?? undefined,
      ),
    );
  }

  /**
   * Rate one of the caller's own assistant messages. The token names the only
   * ratable conversation, exactly as the self-service profile write does.
   */
  @Remote("adminRateMessage")
  adminRateMessage(
    token: string,
    conversationId: string,
    messageId: string,
    input: QaMessageFeedbackInput,
  ): QaMessageFeedback {
    return this.accountRemotes.run(() =>
      this.admin.rateMessage(token, conversationId, messageId, input),
    );
  }

  /**
   * Replay the ratings a browser still holds from before a thumbs reached the
   * Host. Insert-only: what the deployment already records is never rewritten.
   */
  @Remote("adminHarvestFeedback")
  adminHarvestFeedback(
    token: string,
    entries: readonly QaFeedbackHarvestEntry[],
  ): QaFeedbackHarvestResult {
    return this.accountRemotes.run(() =>
      this.admin.harvestFeedback(token, entries),
    );
  }

  @Remote("adminReviewQueue")
  adminReviewQueue(
    token: string,
    cursor: string | null,
    limit: number | null,
    signal: AbortSignal,
  ): Promise<QaAdminPage<QaReviewQueueRow>> {
    return this.accountRemotes.runAsync(() =>
      this.admin.reviewQueue(
        token,
        cursor ?? undefined,
        limit ?? undefined,
        signal,
      ),
    );
  }

  /** Park a conversation for review without rating it. */
  @Remote("adminQueueConversation")
  adminQueueConversation(
    token: string,
    conversationId: string,
    messageId: string | null,
  ): QaReviewQueueItem {
    return this.accountRemotes.run(() =>
      this.admin.queueConversation(
        token,
        conversationId,
        messageId ?? undefined,
      ),
    );
  }

  @Remote("adminSaveReview")
  adminSaveReview(
    token: string,
    input: QaConversationReviewInput,
  ): QaConversationReview {
    return this.accountRemotes.run(() => this.admin.saveReview(token, input));
  }

  @Remote("adminMetrics")
  adminMetrics(token: string, signal: AbortSignal): Promise<QaQualityMetrics> {
    return this.accountRemotes.runAsync(() =>
      this.admin.metrics(token, signal),
    );
  }

  @Remote("adminAudit")
  adminAudit(
    token: string,
    query: QaAuditQuery,
    cursor: string | null,
    limit: number | null,
  ): Promise<QaAdminPage<QaAdminAuditEvent>> {
    return this.accountRemotes.runAsync(() =>
      this.admin.audit(token, query, cursor ?? undefined, limit ?? undefined),
    );
  }

  /** Pin and attest the effective policy. The browser supplies identity only. */
  @Remote("secureSession")
  async secureSession(
    token: string,
    sessionId: string,
  ): Promise<QaLockdownProof> {
    try {
      const accountsForSharing = this.accountRemotes.resolve(this.getConfig());
      const actor = accountsForSharing?.currentUser(token);
      const actualOwnerId = accountsForSharing?.ownerIdOf(sessionId);
      if (actualOwnerId !== undefined && actor?.id !== actualOwnerId) {
        let shared: QaChatAccess | undefined;
        try {
          shared = this.sharing().access(token, sessionId);
        } catch (error) {
          if (
            actor?.role !== "admin" ||
            !this.getConfig().accounts.showOtherUsersChats
          )
            throw error;
        }
        if (shared !== undefined) {
          const proof = await this.admission.secureSessionForUser(
            shared.ownerId,
            sessionId,
          );
          this.sharing().revalidate(token, shared);
          return { ...proof, chatAccess: shared };
        }
      }
      const principal = this.principalForToken(token);
      const proof = await this.admission.secureSession(token, sessionId);
      const accounts = this.accountRemotes.resolve(this.getConfig());
      const ownerId = accounts?.ownerIdOf(sessionId);
      // Admin cross-user viewing is intentionally not credential delegation.
      if (principal?.userId === ownerId)
        this.integrationPrincipals.attest(
          sessionId,
          principal?.userId,
          ownerId,
        );
      const session = this.ctx.sessions.get(SessionId(sessionId));
      const chatAccess =
        actualOwnerId === actor?.id && actor !== undefined
          ? this.sharing().access(token, sessionId)
          : undefined;
      return {
        ...proof,
        ...(chatAccess === undefined ? {} : { chatAccess }),
        ...(session?.header.isSeeded === true &&
        session.header.origin !== "subagent"
          ? { inheritedThroughSeq: Number(session.inheritedEventCount) - 1 }
          : {}),
      };
    } catch (error) {
      // The carrier empties error.details, so the coarse reason rides the
      // wire message for the browser console; the specific mismatch facts
      // stay in this log only.
      const reason =
        error instanceof QaAttestationError
          ? error.reason
          : (ACCOUNTS_REASON_MARKER.exec(
              error instanceof Error ? error.message : "",
            )?.at(1) ?? "attestation-failed");
      this.logger[ADMISSION_ANSWERS.has(reason) ? "warn" : "error"](
        "lockdown.rejected",
        {
          sessionId,
          reason,
          error: error instanceof Error ? error.message : String(error),
        },
      );
      throw new Error(`${CONFIGURATION_ERROR} (reason: ${reason})`, {
        cause: error,
      });
    }
  }

  @Remote("chatVisible")
  chatVisible(token: string): readonly QaChatAccess[] {
    return this.sharing().visible(token);
  }

  @Remote("chatAccess")
  chatAccess(token: string, sessionId: string): QaChatAccess {
    return this.accountRemotes.run(() =>
      this.sharing().access(token, sessionId),
    );
  }

  @Remote("chatDelete")
  chatDelete(token: string, sessionId: string): Promise<QaChatDeletionResult> {
    return this.accountRemotes.runAsync(async () => {
      const config = this.getConfig();
      const accounts = this.accountRemotes.resolve(config);
      if (accounts === undefined || config.session.policy === "fixed")
        throw new QaAccountsError(
          "conversation-not-removable",
          "Chat deletion is unavailable.",
        );
      return await this.chatDeletion.request(accounts, token, sessionId);
    }, sessionId);
  }

  @Remote("chatGrants")
  chatGrants(token: string, sessionId: string): readonly QaChatGrant[] {
    return this.sharing().grants(token, sessionId);
  }

  @Remote("chatSetGrant")
  chatSetGrant(
    token: string,
    sessionId: string,
    email: string,
    mode: QaChatMode | null,
  ): readonly QaChatGrant[] {
    if (
      this.access.isDelegatedChild(sessionId) ||
      this.getConfig().session.policy === "fixed"
    )
      throw new Error("Only an ordinary account-owned chat may be shared.");
    const value = this.sharing().set(token, sessionId, email, mode);
    this.chatTurnGuard.revoke(sessionId);
    return value;
  }

  @Remote("chatAuthors")
  chatAuthors(token: string, sessionId: string): readonly QaChatAuthor[] {
    return this.sharing().authors(token, sessionId);
  }

  @Remote("chatAudit")
  async chatAudit(
    token: string,
    sessionId: string,
    full: boolean,
  ): Promise<QaChatJson> {
    this.requireChatOwner(token, sessionId);
    // Sidebar summaries read stored audit metadata; they do not need an agent.
    if (full) await this.secureSession(token, sessionId);
    this.requireChatOwner(token, sessionId);
    const audit = this.ctx.get("sessionAudit") as
      | { summary(id: string): unknown; audit(id: string): Promise<unknown> }
      | undefined;
    if (audit === undefined) throw new Error("Session audit is unavailable.");
    const value = full
      ? await audit.audit(sessionId)
      : audit.summary(sessionId);
    this.requireChatOwner(token, sessionId);
    return value as QaChatJson;
  }

  @Remote("chatAttachmentPath")
  async chatAttachmentPath(
    token: string,
    sessionId: string,
    attachmentId: string,
  ): Promise<string> {
    const finish = await this.admitChatRead(token, sessionId);
    const value = qaChatAttachmentPath(this.ctx, sessionId, attachmentId);
    finish();
    return value;
  }

  @Remote("chatList")
  async chatList(token: string, signal: AbortSignal): Promise<QaChatJson> {
    return (await this.chatTransport.list(
      token,
      signal,
    )) as unknown as QaChatJson;
  }

  @Remote("chatSearch")
  async chatSearch(
    token: string,
    request: SessionSearchRequest,
    signal: AbortSignal,
  ): Promise<QaChatJson> {
    return (await this.chatTransport.search(
      token,
      request,
      signal,
    )) as unknown as QaChatJson;
  }

  @Remote("chatSelectModel")
  chatSelectModel(
    token: string,
    request: SessionSelectModelRequest,
  ): Promise<SessionSelectModelValue> {
    this.requireChatOwner(token, String(request.sessionId));
    return this.chatTransport.selectModel(token, request, async () => {
      const id = String(request.sessionId);
      if (this.requestScheduler.status(id).waiting === true)
        throw new Error(
          "Wait for the queued request before changing the model.",
        );
      return selectUserModel(this.ctx, this.access, token, request);
    });
  }

  @Remote("chatPage")
  async chatPage(
    token: string,
    request: SessionPageRequest,
    signal: AbortSignal,
  ): Promise<QaChatJson> {
    return (await this.chatTransport.page(
      token,
      request,
      signal,
    )) as unknown as QaChatJson;
  }

  @Remote({ mode: "stream" })
  async *chatFollow(
    token: string,
    request: SessionFollowRequest,
    signal: AbortSignal,
  ): AsyncIterable<QaChatJson> {
    for await (const frame of this.chatTransport.follow(token, request, signal))
      yield frame as unknown as QaChatJson;
  }

  @Remote({ mode: "stream" })
  async *chatControl(
    token: string,
    signal: AbortSignal,
  ): AsyncIterable<QaChatJson> {
    for await (const frame of this.chatTransport.control(token, signal))
      yield frame as unknown as QaChatJson;
  }

  @Remote("chatProjections")
  async chatProjections(
    token: string,
    sessionId: string,
    signal: AbortSignal,
  ): Promise<QaChatJson> {
    return (await this.chatTransport.projections(
      token,
      sessionId,
      signal,
    )) as unknown as QaChatJson;
  }

  @Remote("chatPrompt")
  chatPrompt(
    token: string,
    request: SessionPromptRequest,
    signal: AbortSignal,
  ): Promise<SessionPromptValue> {
    const send = () =>
      this.chatTransport.prompt(token, request, signal, () =>
        this.admitSourceContent(
          token,
          String(request.sessionId),
          request.content,
          String(request.requestId),
        ),
      );
    return this.sourceTurns
      ? this.sourceTurns.submit(
          String(request.sessionId),
          (_id, rpc) => rpc === String(request.requestId),
          send,
        )
      : send();
  }

  @Remote("chatAttachment")
  chatAttachment(
    token: string,
    request: SessionAttachmentRequest,
  ): Promise<SessionAttachmentValue> {
    return this.chatTransport.attachment(token, request);
  }

  @Remote("chatRename")
  chatRename(
    token: string,
    request: SessionRenameRequest,
  ): Promise<SessionRenameValue> {
    return this.chatTransport.rename(token, request);
  }

  @Remote("chatCancel")
  chatCancel(token: string, sessionId: string): Promise<SessionCancelValue> {
    return this.chatTransport.cancel(token, sessionId, () =>
      this.sourceTurns?.cancel(sessionId),
    );
  }

  @Remote("chatUpdateQueue")
  chatUpdateQueue(
    token: string,
    request: SessionUpdateQueueRequest,
  ): Promise<SessionUpdateQueueValue> {
    const action = request.action;
    const id = String(request.sessionId);
    const update = () =>
      this.chatTransport.updateQueue(
        token,
        request,
        action.kind === "edit"
          ? async () => {
              await this.admitSourceContent(
                token,
                String(request.sessionId),
                action.content,
                String(request.itemId),
              );
              this.sourceTurns?.drop(id, String(request.itemId));
            }
          : action.kind === "remove"
            ? () => {
                this.sourceTurns?.drop(id, String(request.itemId));
                return Promise.resolve();
              }
            : undefined,
      );
    return this.sourceTurns && action.kind === "edit"
      ? this.sourceTurns.submit(
          id,
          (key) => key === String(request.itemId),
          update,
        )
      : update();
  }

  private async admitSourceContent(
    token: string,
    sessionId: string,
    content: SessionPromptRequest["content"],
    request: string,
  ) {
    const text = content
      .flatMap((part) => (part.type === "text" ? [part.text] : []))
      .join("\n");
    await this.admitSourceText(token, sessionId, text, request);
  }

  private async admitSourceText(
    token: string,
    sessionId: string,
    text: string,
    request?: string,
  ) {
    const bindings = this.source().searchSources ?? [];
    const name = parseSourceLine(text.replace(/^\/no-review\s+/u, ""))?.name;
    const selected = bindings.find((row) => row.skill === name);
    try {
      await requireSearchSourceAccess(bindings, text, () =>
        this.slashCatalog(token, sessionId),
      );
      if (!selected) return;
      if (!this.sourceTurns || !this.getConfig().accounts.perUserWorkspace)
        throw sourceDenied();
    } catch (error) {
      if (selected) {
        try {
          const actor = this.sharing().owner(token, sessionId).actorId;
          this.logger.info("archive.admission", {
            actor,
            role: this.access.session(token, sessionId).subrole.id,
            session: sessionId,
            request: request ?? randomUUID(),
            source: selected.skill,
            selected: true,
            outcome: "refused",
          });
        } catch {
          /* Unknown or inaccessible sessions have no verified attribution. */
        }
      }
      throw error;
    }
    const binding = { ...selected };
    const actor = this.sharing().owner(token, sessionId).actorId;
    const access = this.access.session(token, sessionId);
    const role = access.subrole.id;
    const verify = async () => {
      const revision = this.access.roles.snapshot();
      const visible = await this.slashCatalog(token, sessionId);
      const session = this.access.session(token, sessionId);
      const live = this.source().searchSources?.find(
        (row) => row.skill === name,
      );
      if (
        !visible.entries.some(
          (e) =>
            e.kind === "skill" &&
            e.name === name &&
            e.searchSource?.label === binding.label.trim(),
        ) ||
        this.access.roles.snapshot() !== revision ||
        live?.directory !== binding.directory ||
        live.linkBase !== binding.linkBase ||
        this.sharing().owner(token, sessionId).actorId !== actor ||
        session.subrole.id !== role ||
        session.adminPreview !== access.adminPreview ||
        (!session.adminPreview &&
          !this.access
            .current(token)
            .subroles.some((candidate) => candidate.id === role))
      )
        throw sourceDenied();
    };
    this.sourceTurns.admit({
      binding,
      session: sessionId,
      actor,
      role,
      verify,
    });
  }

  private async admitChatRead(
    token: string,
    sessionId: string,
    filePath?: string,
  ): Promise<() => void> {
    if (!this.getConfig().accounts.enabled) {
      await this.admission.secureSession(token, sessionId);
      return () => undefined;
    }
    const access = this.sharing().access(token, sessionId);
    await this.secureSession(token, sessionId);
    this.sharing().revalidate(token, access);
    if (
      filePath !== undefined &&
      access.mode !== "owner" &&
      !qaChatPublishedFile(this.ctx, sessionId, filePath, (id, path) =>
        this.provenance.sourceAllowed(id, path),
      )
    )
      throw new Error("This file has not been shared in the chat.");
    return () => {
      this.sharing().revalidate(token, access);
    };
  }

  private requireChatOwner(token: string, sessionId: string): void {
    if (this.getConfig().accounts.enabled)
      this.sharing().owner(token, sessionId);
  }

  /** Return canonical Host snapshots from plugin-owned durable provenance. */
  @Remote("sources")
  async sources(
    token: string,
    sessionId: string,
  ): Promise<readonly QaTurnSources[]> {
    const finish = await this.admitChatRead(token, sessionId);
    finish();
    return this.provenance.bundles(sessionId);
  }

  /**
   * The tool calls of one chat that wait for the operator. Read-only: a
   * deployment with blocked approvals answers with an empty list.
   */
  @Remote("pendingApprovals")
  async pendingApprovals(
    token: string,
    sessionId: string,
  ): Promise<readonly QaPendingApproval[]> {
    await this.secureSession(token, sessionId);
    if (
      this.getConfig().accounts.enabled &&
      this.sharing().access(token, sessionId).mode !== "owner"
    )
      return [];
    return this.approvals.list(sessionId);
  }

  /**
   * Apply the operator's answer to one parked call. The id must belong to a
   * request of this chat; an answer that lost the race (the turn was stopped,
   * the agent went away) is refused with `false`.
   */
  @Remote("answerApproval")
  async answerApproval(
    token: string,
    sessionId: string,
    requestId: string,
    decision: QaApprovalDecision,
  ): Promise<boolean> {
    this.requireChatOwner(token, sessionId);
    await this.admission.secureSession(token, sessionId);
    this.requireChatOwner(token, sessionId);
    return this.approvals.answer(sessionId, requestId, decision);
  }

  /**
   * The questions of one chat that wait for the operator. Read-only: a
   * deployment with unsupported questions answers with an empty list.
   */
  @Remote("pendingQuestions")
  async pendingQuestions(
    token: string,
    sessionId: string,
  ): Promise<readonly QaPendingQuestion[]> {
    await this.secureSession(token, sessionId);
    if (
      this.getConfig().accounts.enabled &&
      this.sharing().access(token, sessionId).mode !== "owner"
    )
      return [];
    return this.userQuestions.list(sessionId);
  }

  /** Forms stay owner-scoped; UUIDs and a browser-supplied session never grant access. */
  private async admitForm(token: string, sessionId: string): Promise<void> {
    try {
      this.requireChatOwner(token, sessionId);
      await this.secureSession(token, sessionId);
      this.requireChatOwner(token, sessionId);
    } catch {
      throw new QaFormError("ACCESS_DENIED", "Form access is unavailable.");
    }
  }

  @Remote("listForms")
  async listForms(
    token: string,
    sessionId: string,
  ): Promise<QaFormResult<QaFormView[]>> {
    try {
      await this.admitForm(token, sessionId);
      if (!this.getConfig().forms.enabled) return { ok: true, value: [] };
      this.formGate.touch(sessionId);
      const service = this.forms();
      return {
        ok: true,
        value: service.store
          .list(sessionId)
          .map((r) => service.view(r, this.formGate.waiting(r.id))),
      };
    } catch (error) {
      return formFailure(error);
    }
  }

  @Remote("getForm")
  async getForm(
    token: string,
    sessionId: string,
    formId: string,
  ): Promise<QaFormResult<QaFormView>> {
    try {
      await this.admitForm(token, sessionId);
      const s = this.forms();
      return {
        ok: true,
        value: s.view(s.get(sessionId, formId), this.formGate.waiting(formId)),
      };
    } catch (error) {
      return formFailure(error);
    }
  }

  @Remote("mutateForm")
  async mutateForm(
    token: string,
    sessionId: string,
    command: QaFormCommand,
  ): Promise<QaFormResult<QaFormView>> {
    try {
      await this.admitForm(token, sessionId);
      const s = this.forms(),
        r = s.command(sessionId, command);
      this.logger.info("form.mutated", {
        sessionId,
        formId: r.id,
        action: command.action,
        revision: r.revision,
        status: r.status,
      });
      this.formGate.notify(r, command.action === "pause");
      return { ok: true, value: s.view(r, this.formGate.waiting(r.id)) };
    } catch (error) {
      return formFailure(error);
    }
  }

  @Remote("validateFormStep")
  async validateFormStep(
    token: string,
    sessionId: string,
    formId: string,
    stepId: string,
    revision: number,
  ): Promise<QaFormResult<null>> {
    try {
      await this.admitForm(token, sessionId);
      this.forms().step(sessionId, formId, stepId, revision);
      return { ok: true, value: null };
    } catch (error) {
      return formFailure(error);
    }
  }

  @Remote("formCapabilities")
  async formCapabilities(): Promise<{
    enabled: boolean;
    schemaVersion: number;
    upload: boolean;
  }> {
    return {
      enabled: this.getConfig().forms.enabled,
      schemaVersion: 1,
      upload:
        this.getConfig().accounts.enabled &&
        this.ctx.get("fileUploads") !== undefined &&
        this.formAttachments.available(),
    };
  }

  @Remote("readFormAttachment")
  async readFormAttachment(
    token: string,
    sessionId: string,
    formId: string,
    resourceId: string,
  ): Promise<QaFormResult<{ name: string; media_type: string; data: string }>> {
    try {
      await this.admitForm(token, sessionId);
      const s = this.forms(),
        r = s.get(sessionId, formId);
      const file = Object.values(r.attachments)
        .flat()
        .find((f) => f.resource_id === resourceId);
      if (!file)
        return {
          ok: false,
          error: {
            code: "ACCESS_DENIED",
            message: "File access is unavailable.",
          },
        };
      const data = s.store.resource(formId, resourceId);
      this.requireChatOwner(token, sessionId);
      return {
        ok: true,
        value: {
          name: file.name,
          media_type: file.media_type,
          data: Buffer.from(data).toString("base64"),
        },
      };
    } catch (error) {
      return formFailure(error);
    }
  }

  /**
   * Apply the operator's answers to one parked question request. Every question
   * of the request must be present in `answers`; one the browser omits reads as
   * a skip.
   */
  @Remote("answerQuestion")
  async answerQuestion(
    token: string,
    sessionId: string,
    requestId: string,
    answers: readonly QaQuestionAnswerItem[],
  ): Promise<boolean> {
    this.requireChatOwner(token, sessionId);
    await this.admission.secureSession(token, sessionId);
    this.requireChatOwner(token, sessionId);
    return this.userQuestions.answer(sessionId, requestId, answers);
  }

  /** Close a parked question request without answering it. */
  @Remote("cancelQuestion")
  async cancelQuestion(
    token: string,
    sessionId: string,
    requestId: string,
  ): Promise<boolean> {
    this.requireChatOwner(token, sessionId);
    await this.admission.secureSession(token, sessionId);
    this.requireChatOwner(token, sessionId);
    return this.userQuestions.cancel(sessionId, requestId);
  }

  /**
   * Narrow read-only preview capability for files already present as sources.
   *
   * The readable roots mirror the per-user execution guard: the chat's own cwd
   * plus the deployment's shared read-only directories and the attachment
   * store. Without that mirroring a source the model was explicitly allowed to
   * read — the normal case for a deployment whose docs and code live beside
   * the per-account scratch directory — could never be opened in the panel.
   */
  @Remote("readSourceFile")
  async readSourceFile(
    token: string,
    sessionId: string,
    sourcePath: string,
    selection?: QaSpreadsheetPreviewSelection,
  ): Promise<QaSourceFilePreview> {
    const finish = await this.admitChatRead(token, sessionId, sourcePath);
    return this.resourceReader(sessionId, finish).readSourceFile(
      sourcePath,
      selection,
    );
  }

  /** Load one relative raster illustration of an attested Markdown source. */
  @Remote("readSourceImage")
  async readSourceImage(
    token: string,
    sessionId: string,
    sourcePath: string,
    imagePath: string,
  ): Promise<string> {
    const finish = await this.admitChatRead(token, sessionId, sourcePath);
    return this.resourceReader(sessionId, finish).readSourceImage(
      sourcePath,
      imagePath,
    );
  }

  /**
   * List one directory of the chat's own workspace for the files panel.
   *
   * Browsing is deliberately narrower than the source preview: it stays inside
   * the chat's own directory tree, so a visitor can look at what their
   * conversation produced and at nothing else of the deployment.
   * `readWorkspaceFile` opens one entry of such a listing.
   */
  @Remote("listWorkspaceFiles")
  async listWorkspaceFiles(
    token: string,
    sessionId: string,
    path: string,
  ): Promise<QaWorkspaceListing> {
    this.requireChatOwner(token, sessionId);
    await this.admission.secureSession(token, sessionId);
    const { config, cwd } = this.browseContext(sessionId);
    try {
      const listing = await listWorkspaceDirectory({
        dirPath: path ?? "",
        cwd,
        maxEntries: config.sources.filePreview.maxListingEntries,
      });
      this.requireChatOwner(token, sessionId);
      return listing;
    } catch (error) {
      throw this.browseRefusal("workspace.list-refused", sessionId, error);
    }
  }

  /**
   * Read one file of the chat's workspace: text when it decodes as UTF-8, bytes
   * when it does not, so a document the agent produced can be downloaded while
   * a note previews inline. The readable roots are the ones the model itself
   * may read; unlike the source preview this does not require the file to be
   * recorded evidence, because the panel is browsing a tree rather than
   * reopening a cited source.
   */
  @Remote("readWorkspaceFile")
  async readWorkspaceFile(
    token: string,
    sessionId: string,
    path: string,
  ): Promise<QaWorkspaceFile> {
    const finish = await this.admitChatRead(token, sessionId, path);
    return this.resourceReader(sessionId, finish).readWorkspaceFile(path);
  }

  /** Download one bounded chunk after revalidating this chat's ownership. */
  @Remote("readWorkspaceFileChunk")
  async readWorkspaceFileChunk(
    token: string,
    sessionId: string,
    path: string,
    offset: number,
    version: string | null,
    sha256Prefix?: string,
  ): Promise<QaWorkspaceFileChunk> {
    const finish = await this.admitChatRead(token, sessionId, path);
    return this.resourceReader(sessionId, finish).readWorkspaceFileChunk(
      path,
      offset,
      version,
      sha256Prefix,
    );
  }

  @Remote("documentWorkflowStatus")
  async documentWorkflowStatus(
    token: string,
    sessionId: string,
    workflowId: string,
  ): Promise<QaDocumentWorkflowStatus> {
    const finish = await this.admitChatRead(token, sessionId);
    const { cwd } = this.browseContext(sessionId);
    const workflow = (this.ctx.get("documents") as DocumentsFace | undefined)
      ?.workflow;
    if (workflow === undefined)
      throw new Error("Document workflow is unavailable.");
    const view = await workflow.read(
      { workspaceRoot: cwd, sessionId },
      workflowId,
    );
    finish();
    return {
      id: view.id,
      revision: view.revision,
      status: view.status,
      sha256: view.draft?.sha256 ?? null,
      blockers: view.blockers,
    };
  }

  /** Browser-authenticated human consent; intentionally absent from the agent's tool registry. */
  @Remote("approveDocumentWorkflow")
  async approveDocumentWorkflow(
    token: string,
    sessionId: string,
    workflowId: string,
    revision: number,
    sha256: string,
  ): Promise<QaDocumentWorkflowStatus> {
    this.requireChatOwner(token, sessionId);
    await this.admission.secureSession(token, sessionId);
    this.requireChatOwner(token, sessionId);
    const caller = this.principalForToken(token);
    const ownerId =
      this.accountRemotes.resolve(this.getConfig())?.ownerIdOf(sessionId) ??
      (this.getConfig().accounts.enabled
        ? undefined
        : this.principalForSession(sessionId)?.userId);
    if (caller === undefined || ownerId !== caller.userId)
      throw new Error("Document approval requires the chat owner's account.");
    const { cwd } = this.browseContext(sessionId);
    const workflow = (this.ctx.get("documents") as DocumentsFace | undefined)
      ?.workflow;
    if (workflow === undefined)
      throw new Error("Document workflow is unavailable.");
    const view = await workflow.approve(
      { workspaceRoot: cwd, sessionId },
      workflowId,
      revision,
      sha256,
      caller.userId,
    );
    return {
      id: view.id,
      revision: view.revision,
      status: view.status,
      sha256: view.draft?.sha256 ?? null,
      blockers: view.blockers,
    };
  }

  /**
   * Render one Word document of the chat's workspace as a PDF for the panel.
   *
   * The conversion is the document pipeline's own, reached through the service
   * `@yadsh/dsh-documents` publishes for its Host siblings — the panel gets the
   * same providers, limits and refusals the `document_*` tools see, and a
   * deployment without that plugin refuses instead of showing a guess. The
   * produced PDF is read back here and travels as base64, so the audience never
   * reaches an unfenced byte route.
   */
  @Remote("previewWorkspaceDocument")
  async previewWorkspaceDocument(
    token: string,
    sessionId: string,
    path: string,
    selection?: QaSpreadsheetPreviewSelection,
  ): Promise<QaDocumentPreview> {
    const finish = await this.admitChatRead(token, sessionId, path);
    return this.resourceReader(sessionId, finish).previewWorkspaceDocument(
      path,
      selection,
    );
  }

  /**
   * Shared admission facts of both browse methods: the preview switch is what
   * opens the panel's file reading at all, and the chat's cwd is the tree that
   * browsing is confined to.
   */
  private browseContext(sessionId: string): {
    readonly config: ResolvedQaSurfaceConfig;
    readonly cwd: string;
  } {
    const config = this.getConfig();
    if (!config.sources.filePreview.enabled) {
      throw sourcePreviewRefusal("unavailable");
    }
    const agent = this.ctx.agents.get(SessionId(sessionId));
    const cwd = agent?.session.header.cwd;
    if (cwd === undefined) throw sourcePreviewRefusal("unavailable");
    return { config, cwd };
  }

  private resourceReader(
    sessionId: string,
    finish: () => void,
  ): QaResourceReader {
    const { config, cwd } = this.browseContext(sessionId);
    const attachmentRoot = this.admission.attachmentRoot();
    const { maxBytes, maxMarkdownRenderBytes, renderFrontmatter } =
      config.sources.filePreview;
    return new QaResourceReader({
      sessionId,
      file: {
        cwd,
        sharedReadOnlyRoots: config.lockdown.sharedReadOnlyRoots,
        ...(attachmentRoot === undefined ? {} : { attachmentRoot }),
        maxBytes,
        maxMarkdownRenderBytes,
        renderFrontmatter,
      },
      isEvidence: (path) =>
        this.provenance.sourceAllowed(sessionId, path, {
          includeDiscovered: true,
        }),
      documents: () => this.ctx.get("documents") as DocumentsFace | undefined,
      finish,
      refusal: (event, error) => this.browseRefusal(event, sessionId, error),
    });
  }

  /** Preserve the wire reason and log it for endpoints with a refusal event. */
  private browseRefusal(
    event: string | undefined,
    sessionId: string,
    error: unknown,
  ): Error {
    const reason =
      error instanceof QaSourcePreviewError ? error.reason : "unavailable";
    if (event !== undefined) this.logger.debug(event, { sessionId, reason });
    return sourcePreviewRefusal(reason);
  }

  /** Every personal skill of the token's account, sorted by name. */
  @Remote("skillsList")
  skillsList(token: string): { readonly skills: readonly QaSkillSummary[] } {
    return this.skillRemotes.list(token);
  }

  /** One personal skill with the body, its preserved frontmatter and revision. */
  @Remote("skillsGet")
  skillsGet(token: string, name: string): QaSkillDocument {
    return this.skillRemotes.get(token, name);
  }

  /** Create one skill directory below the account's own workspace. */
  @Remote("skillsCreate")
  skillsCreate(token: string, input: QaSkillDraftInput): QaSkillDocument {
    return this.skillRemotes.create(token, input);
  }

  /**
   * Replace one skill. `expectedRevision` is the revision the editor read; a
   * mismatch is refused rather than overwriting an edit made elsewhere.
   */
  @Remote("skillsUpdate")
  skillsUpdate(
    token: string,
    name: string,
    input: QaSkillDraftInput,
  ): QaSkillDocument {
    return this.skillRemotes.update(token, name, input);
  }

  /** Remove one skill into the account's own trash directory. */
  @Remote("skillsRemove")
  skillsRemove(
    token: string,
    name: string,
    expectedRevision: string | null,
  ): QaSkillRemoval {
    return this.skillRemotes.remove(token, name, expectedRevision);
  }

  /**
   * Check an unsaved draft: the file a save would write and the diagnostics
   * for it. `name` names the stored skill being edited, or null to create one.
   */
  @Remote("skillsValidate")
  skillsValidate(
    token: string,
    name: string | null,
    input: QaSkillDraftInput,
  ): QaSkillValidation {
    return this.skillRemotes.validate(token, name, input);
  }

  /**
   * The tool catalog the picker offers, with availability computed against
   * this deployment's QA scope. Declaring a tool here never grants it.
   */
  @Remote("skillsTools")
  skillsTools(token: string): {
    readonly tools: readonly QaSkillToolDescriptor[];
  } {
    return this.skillRemotes.tools(token);
  }

  /**
   * The slash entries this browser may offer for one chat: the session's
   * user-invocable skills and its agent's effective commands, already cut down
   * by the deployment policy and by the chat's role. The browser filters and
   * ranks this list; it never widens it.
   *
   * Enabled is reported rather than assumed, so a page that loaded before the
   * operator flipped the master switch learns the truth instead of showing an
   * empty palette forever.
   */
  @Remote("slashCatalog")
  async slashCatalog(
    token: string,
    sessionId: string,
  ): Promise<QaSlashCatalog> {
    const catalog = await this.slashRemotes.catalog(token, sessionId);
    const bindings = this.source().searchSources ?? [];
    if (!bindings.length || !catalog.enabled) return catalog;
    const config = this.getConfig();
    const names = new Set(bindings.map(({ skill }) => skill));
    const allowed = new Set<string>();
    const base = {
      ...catalog,
      entries: catalog.entries.filter(
        (entry) => entry.kind !== "skill" || !names.has(entry.name),
      ),
    };
    if (
      config.accounts.enabled &&
      config.accounts.perUserWorkspace &&
      this.sourceTurns
    ) {
      try {
        const draft = parseSlashDraftTarget(sessionId);
        if (!draft) this.sharing().owner(token, sessionId);
        const target = draft ?? this.access.session(token, sessionId);
        const roleId =
          "subroleId" in target ? target.subroleId : target.subrole.id;
        const current = await this.access.slashDraftSkills(
          token,
          roleId,
          target.adminPreview,
          draft === undefined ? sessionId : undefined,
          true,
        );
        const skills = current.skills.filter(
          (skill) =>
            names.has(skill.name) &&
            skill.source !== QA_USER_SKILLS_SOURCE &&
            !skill.invocation.modelInvocable &&
            current.sourcePolicies.some(
              (policy) =>
                userInvocableSkillNames(policy).includes(skill.name) &&
                (policy.tools.includes(SOURCE_READER_TOOL) ||
                  (policy.grantableTools.includes(SOURCE_READER_TOOL) &&
                    current.metadata
                      .get(skill.name)
                      ?.requiredTools.includes(SOURCE_READER_TOOL))),
            ),
        );
        for (const skill of skills) allowed.add(skill.name);
        const entries = buildSlashCatalog({
          skills: skills.map((skill) => ({
            name: skill.name,
            description: skill.description,
            modelInvocable: false,
          })),
          commands: [],
          skillPolicy: config.slashCommands.skills,
          commandPolicy: config.slashCommands.commands,
          commandSurface: "inactive",
        });
        return projectSearchSources(
          { ...base, entries: [...entries, ...base.entries] },
          bindings,
          allowed,
        );
      } catch {
        // A revoked subrole or an unavailable registry hides every bound source.
        this.logger.debug("slash.catalog.source-role-unavailable", {});
      }
    }
    return projectSearchSources(base, bindings, allowed);
  }

  /**
   * Run one human command line. The line is the whole request — the browser
   * sends no name, no kind and no descriptor, so there is nothing for it to
   * forge; admission re-derives the name and re-checks the policy against the
   * deployment's own config.
   *
   * A command never becomes a model message: the native runtime answers it and
   * writes `command/run`/`command/done` into the session log, which is where
   * the transcript row is read from.
   */
  @Remote("slashExecute")
  async slashExecute(
    token: string,
    sessionId: string,
    line: string,
    attachments: readonly QaSlashSubmitAttachment[],
    modes?: readonly QaAnswerMode[],
  ): Promise<QaSlashExecution> {
    const execute = async () => {
      await this.admitSourceText(token, sessionId, line);
      return this.slashRemotes.execute(token, sessionId, line, attachments);
    };
    const run = () =>
      this.sourceTurns && /^\/no-review\s/u.test(line)
        ? this.sourceTurns.submit(
            sessionId,
            (_id, rpc, text) =>
              rpc === undefined &&
              text === line.replace(/^\/no-review\s+/u, "").trim(),
            execute,
          )
        : execute();
    if (modes === undefined) return run();
    const proof = await this.secureSession(token, sessionId);
    if (
      proof.chatAccess !== undefined &&
      proof.chatAccess.mode !== "owner" &&
      proof.chatAccess.mode !== "collaborate"
    )
      throw new Error("Read-only chat access cannot change answer modes.");
    return this.answerModes.withCommand(sessionId, modes, run);
  }

  /** Trusted server-side review scope; intentionally absent from the RPC API. */
  withAnswerReview<T>(
    sessionId: string,
    signal: AbortSignal,
    run: () => Promise<T>,
  ): Promise<T> {
    return this.answerModes.withAnswerReview(sessionId, signal, run);
  }

  @Remote("prepareAnswerModes")
  async prepareAnswerModes(
    token: string,
    sessionId: string,
    requestId: string,
    modes: readonly QaAnswerMode[],
  ): Promise<boolean> {
    const proof = await this.secureSession(token, sessionId);
    if (
      proof.chatAccess !== undefined &&
      proof.chatAccess.mode !== "owner" &&
      proof.chatAccess.mode !== "collaborate"
    )
      throw new Error("Read-only chat access cannot change answer modes.");
    this.answerModes.prepare(sessionId, requestId, modes);
    return true;
  }

  /**
   * Register (or drop) the integration API's routes for the current config.
   *
   * The key is the whole registration decision — whether the API is on and
   * where it lives — so a config change that does not move the endpoints
   * leaves the live routes alone, and turning the API off disposes them
   * immediately rather than at the next restart.
   */
  private refreshIntegrationRoutes(): void {
    const config = this.getConfig();
    const key =
      config.integration.enabled && config.accounts.enabled
        ? `${config.integration.basePath}:${String(config.integration.maxRequestBytes)}:${String(config.integration.maxAttachmentBytes)}:${String(config.integration.maxAttachments)}`
        : undefined;
    if (key === this.integrationRouteKey) return;
    this.disposeIntegrationRoutes?.();
    this.disposeIntegrationRoutes = undefined;
    this.integrationRouteKey = undefined;
    if (key === undefined || this.webServer === undefined) return;
    try {
      this.disposeIntegrationRoutes = registerQaIntegrationRoutes(
        this.webServer,
        { config, service: this.integration, logger: this.logger },
      );
      this.integrationRouteKey = key;
      this.logger.info("integration.routes-registered", {
        basePath: config.integration.basePath,
      });
    } catch (error) {
      // A collision on (kind, path) means another plugin owns the namespace.
      // The page and the accounts keep working; only the API stays off, and
      // the operator sees why.
      this.logger.error("integration.routes-failed", {
        basePath: config.integration.basePath,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private refreshOidcRoute(): void {
    const config = this.getConfig();
    const key =
      config.enabled && config.accounts.enabled && config.accounts.oidc.enabled
        ? JSON.stringify([config.accounts.oidc, config.route.path])
        : undefined;
    if (key === this.oidcRouteKey) return;
    this.disposeOidcRoute?.();
    this.disposeOidcRoute = undefined;
    this.oidcRouteKey = undefined;
    this.oidc.clear();
    if (!key || !this.webServer) return;
    try {
      this.disposeOidcRoute = registerQaOidcRoute(
        this.webServer,
        config,
        this.oidc,
      );
      this.oidcRouteKey = key;
      this.logger.info("oidc.route-registered", {});
    } catch {
      this.logger.error("oidc.route-unavailable", {});
    }
  }

  private refreshRoute(): void {
    const config = this.getConfig();
    // Kiosk: the harness route policy owns the QA paths and serves the
    // application there directly. This plugin's navigation redirect route
    // must not register — a named route shadows the fallback seat, so it
    // would bounce every /qa navigation to /?marker while the policy bounces
    // / back to /qa: a redirect loop. The kiosk key keeps the transition
    // machinery honest (dispose on entering kiosk, no re-registration, one
    // log line per transition).
    const key = qaKioskDeployment()
      ? "kiosk"
      : config.enabled
        ? `${config.route.path}:${config.route.matchChildren}`
        : undefined;
    if (key === this.routeKey) return;
    this.disposeRoute?.();
    this.disposeRoute = undefined;
    this.routeKey = undefined;
    if (key === undefined || this.webServer === undefined) return;
    if (key === "kiosk") {
      this.logger.info("route.kiosk", {
        message:
          "DSH_UI_MODE=qa: the navigation redirect route is not registered; the harness route policy serves the QA surface directly",
      });
      this.routeKey = key;
      return;
    }
    this.disposeRoute = registerQaNavigationRoute(this.webServer, config, {
      launchToken: this.launchToken,
    });
    this.routeKey = key;
  }

  private refreshPwaRoute(): void {
    const path = qaPwaAppPath(this.getConfig());
    if (path === this.pwaPath) return;
    this.disposePwaRoute?.();
    this.disposePwaRoute = undefined;
    this.pwaPath = undefined;
    if (path === undefined || this.webServer === undefined) return;
    try {
      this.disposePwaRoute = registerQaPwaRoute(
        this.webServer,
        path,
        () => this.getConfig().branding.title,
      );
      this.pwaPath = path;
    } catch (error) {
      this.logger.warn("pwa.route-unavailable", {
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /**
   * A deployment that set `lockdown.allowSlashCommands: true` before this
   * section existed keeps the behaviour it asked for — skills at `all`,
   * commands denied — and is told so once per configuration change, because
   * "skills appeared after the upgrade" is otherwise indistinguishable from a
   * defect. Commands are never part of that fallback: an upgrade must not hand
   * the user a control-plane command nobody named.
   */
  private warnLegacySlashDefaults(): void {
    if (!this.getConfig().slashCommands.legacyDefaults) return;
    this.logger.warn("slash.legacy-defaults", {
      message:
        "lockdown.allowSlashCommands=true without a slashCommands section: every user-invocable skill is admitted and no human command is. Declare slashCommands.commands to enable commands explicitly.",
    });
  }

  /**
   * The document pipeline moved out of this plugin into `@yadsh/dsh-documents`.
   * A deployment whose profile still carries the old `documents` section would
   * otherwise lose its Docling endpoint and artifact root silently, so the
   * leftover section is reported once per configuration change instead.
   */
  private warnDocumentsMoved(): void {
    // The section is no longer part of this plugin's schema, so it is read off
    // the raw entry: unknown keys survive schema parsing on purpose.
    const legacy = (this.source() as { documents?: Record<string, unknown> })
      .documents;
    if (legacy === undefined || Object.keys(legacy).length === 0) return;
    this.logger.warn("documents.moved", {
      plugin: "@yadsh/dsh-documents",
      message:
        "the documents section moved to the @yadsh/dsh-documents plugin; the copy under qa-surface is ignored",
    });
  }
}

export {
  ConfigSchema,
  DEFAULT_QA_SURFACE_CONFIG,
  normalizeRoutePath,
  resolveConfig,
} from "./config.js";
export { QaAttestationError } from "./attestation.js";
export type { QaAttestationReason } from "./attestation.js";
export { QaAccounts, QaAccountsError } from "./accounts/store.js";
export { entryRedirectRow, entryRedirectScript } from "./entry-redirect.js";
export { registerQaNavigationRoute } from "./host-route.js";
export { QaIntegrationPrincipalBindings } from "./integration-principals.js";
export { qaToolDenial, qaToolPolicyPlan } from "./lockdown-policy.js";
export { QaPolicyAdmission } from "./secure-session.js";
export { QaAccessService } from "./access/service.js";
export { QaRoleRepository } from "./access/role-repository.js";
export { QaAgentToolGrants } from "./enforcement/tool-grants.js";
export {
  defaultCapabilityConfig,
  normalizeCapabilityConfig,
  normalizeUserAccess,
  resolveCapabilityPolicy,
  resolveSkillAccess,
} from "./access/model.js";
export {
  parseQaSkillMetadata,
  resolveSkillVisibility,
} from "./access/skill-metadata.js";
export {
  QaPromptNotes,
  renderUserIdentity,
  QA_IDENTITY_NOTE,
  QA_SOURCES_NOTE,
} from "./prompt-notes.js";
export * from "./provenance/index.js";
export type * from "./types.js";
export default QaSurface;
