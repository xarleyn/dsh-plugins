import type { ClientRemote } from "@deepseek-ai/dsh-api-gateway/client";
import type {
  ISessions,
  SessionFace,
} from "@deepseek-ai/dsh-api-session-controller/client";
import type {} from "@deepseek-ai/dsh-api-session-controller/remote";
import type {} from "@deepseek-ai/dsh-agent-preset-registry/remote";
import type { UiConversation } from "@deepseek-ai/dsh-client-ui-conversation/client";
import type {
  QaAccountNotificationsInput,
  QaAccountProfileInput,
  QaAccountSession,
  QaAccountStartersInput,
  QaAccountStarter,
  QaAccountUserPublic,
  QaAccessAdminSnapshot,
  QaApprovalDecision,
  QaClaimResult,
  QaLockdownProof,
  QaModelCatalogEntry,
  QaModelOptions,
  QaOwnershipEntry,
  QaPasswordResetRequest,
  QaPendingApproval,
  QaPendingQuestion,
  QaQuestionAnswerItem,
  QaQueueStatus,
  QaIssuedServiceToken,
  QaServiceTokenCreateInput,
  QaServiceTokenSummary,
  QaSessionState,
  QaSkillDocument,
  QaSkillDraftInput,
  QaSkillRemoval,
  QaSkillSummary,
  QaSkillToolDescriptor,
  QaSkillValidation,
  QaSourceFilePreview,
  QaTurnSources,
  QaWhoamiResult,
  QaDocumentPreview,
  QaSpreadsheetPreviewSelection,
  QaWorkspaceFile,
  QaWorkspaceFileChunk,
  QaDocumentWorkflowStatus,
  QaWorkspaceListing,
  QaCapabilitySelection,
  QaCurrentAccess,
  QaSessionAccess,
  QaSkillActivationRecord,
  QaSkillAssignmentOverride,
  QaSubrole,
  QaUserAccess,
  QaAdminAuditEvent,
  QaAdminOverview,
  QaAdminPage,
  QaAdminSkillScope,
  QaAdminSkillsView,
  QaAdminUserDetail,
  QaAdminUserRow,
  QaAdminUserUpdate,
  QaAuditQuery,
  QaConversationDetail,
  QaConversationDeletion,
  QaConversationQuery,
  QaConversationReview,
  QaConversationReviewInput,
  QaConversationSummary,
  QaExpertMemoryDraft,
  QaExpertMemoryPage,
  QaExpertMemoryPublicationDraft,
  QaExpertMemoryRecord,
  QaExpertMemoryScope,
  QaFeedbackQuery,
  QaFeedbackRow,
  QaMessageFeedback,
  QaMessageFeedbackInput,
  QaQualityMetrics,
  QaReviewQueueItem,
  QaReviewQueueRow,
  QaSlashCatalog,
  QaSlashExecution,
  QaSlashSubmitAttachment,
  QaUserQuery,
} from "../types.js";
import type {
  QaMaintenanceInput,
  QaMaintenanceNotice,
  QaMaintenanceWindow,
} from "../types/maintenance.js";

/** Wire content one prompt carries: text plus base64 image uploads. */
export type QaPromptContent = Parameters<SessionFace["prompt"]>[0];

/** DSH session runtime surface the QA controller is allowed to touch. */
export type QaSessions = ISessions & {
  /** Register an exact id admitted by authenticated QA create/read before retain. */
  rememberAdmitted?(sessionId: string): void;
};

/** Narrow client API slice used to pin the preset and model of a fresh chat. */
export type QaSessionsApi = {
  selectModel: ClientRemote["session"]["selectModel"];
  selectAgentPreset: ClientRemote["agentPresets"]["select"];
};

/**
 * Conversation assembly the QA transcript is projected from: the per-Session
 * binding carries the assembled Chat view (nodes, partials, tool calls).
 */
export type QaConversation = Pick<UiConversation, "binding">;

/**
 * Attestation channel to the Host admission boundary
 * (`qaSurface/secureSession`). The account token rides as the first argument
 * when accounts are enabled; an empty string is the anonymous caller.
 */
export type QaSecureSession = (
  token: string,
  sessionId: string,
) => Promise<
  | { readonly ok: true; readonly value: QaLockdownProof }
  | { readonly ok: false; readonly error: unknown }
>;

/** Host-authoritative creation: identity, cwd and policy never come from the browser. */
export type QaCreateSession = (
  token: string,
  subroleId: string | null,
  adminPreview: boolean,
) => Promise<RemoteResult<string>>;

/** Owner-scoped exact-history branch; the Host chooses all child policy. */
export type QaForkSession = (
  token: string,
  sourceId: string,
  answerSeq: number,
) => Promise<RemoteResult<string>>;

/**
 * The Host's live read of the request ceiling (`qaSurface/queueStatus`), asked
 * per send and for the current waiting chat. Supplying a session id requires
 * current account read access; global reads expose counts only.
 */
export type QaQueueStatusRemote = (
  token?: string,
  sessionId?: string,
) => Promise<RemoteResult<QaQueueStatus>>;

/** Role selector plus administrator mutation channel. */
export interface QaAccessApi {
  userModels?(
    token: string,
    sessionId: string | null,
    subroleId: string | null,
    adminPreview: boolean,
  ): Promise<RemoteResult<QaModelOptions>>;
  current(token: string): Promise<RemoteResult<QaCurrentAccess>>;
  session(
    token: string,
    sessionId: string,
  ): Promise<RemoteResult<QaSessionAccess>>;
  admin(token: string): Promise<RemoteResult<QaAccessAdminSnapshot>>;
  createSubrole(
    token: string,
    input: QaSubrole,
  ): Promise<RemoteResult<QaSubrole>>;
  updateSubrole(
    token: string,
    id: string,
    input: QaSubrole,
  ): Promise<RemoteResult<QaSubrole>>;
  deleteSubrole(
    token: string,
    id: string,
    replacementId: string | null,
  ): Promise<RemoteResult<{ readonly deleted: boolean }>>;
  updateCommon(
    token: string,
    input: QaCapabilitySelection,
  ): Promise<RemoteResult<QaCapabilitySelection>>;
  updateAssignment(
    token: string,
    userId: string,
    input: QaUserAccess,
  ): Promise<RemoteResult<QaUserAccess>>;
  /** The pairs the Host can serve, for writing a model policy by picking one. */
  modelCatalog(
    token: string,
  ): Promise<RemoteResult<readonly QaModelCatalogEntry[]>>;
  updateSkillOverride(
    token: string,
    input: QaSkillAssignmentOverride,
  ): Promise<RemoteResult<readonly QaSkillAssignmentOverride[]>>;
  skillActivations(
    token: string,
    sessionId: string,
  ): Promise<RemoteResult<readonly QaSkillActivationRecord[]>>;
}

export type QaMaintenanceFeed = (
  token: string,
  signal?: AbortSignal,
) => Promise<RemoteResult<readonly QaMaintenanceNotice[]>>;

export interface QaMaintenanceAdminApi {
  list(
    token: string,
    signal?: AbortSignal,
  ): Promise<RemoteResult<readonly QaMaintenanceWindow[]>>;
  save(
    token: string,
    id: string,
    revision: number | null,
    input: QaMaintenanceInput,
  ): Promise<RemoteResult<boolean>>;
  cancel(
    token: string,
    id: string,
    revision: number,
  ): Promise<RemoteResult<boolean>>;
}

/**
 * The administrative console's wire surface. Every call carries the caller's
 * token and nothing else identifying: the Host resolves the actor, checks the
 * permission the method needs and answers with the audience-safe refusal code
 * the page renders.
 */
export interface QaAdminApi {
  readonly maintenance: QaMaintenanceAdminApi;
  /**
   * The four aggregate pages (`overview`, `conversations`, `reviewQueue`,
   * `metrics`) take the caller's cancellation: each of them reads the newest
   * conversation logs of the deployment, which is minutes of work on a real
   * store, and a page that has been left must stop waiting for the answer
   * instead of holding the request — and the deployment's log reader — open.
   */
  overview(
    token: string,
    signal?: AbortSignal,
  ): Promise<RemoteResult<QaAdminOverview>>;
  users(
    token: string,
    query: QaUserQuery,
    cursor: string | null,
    limit: number | null,
  ): Promise<RemoteResult<QaAdminPage<QaAdminUserRow>>>;
  user(token: string, userId: string): Promise<RemoteResult<QaAdminUserDetail>>;
  updateUser(
    token: string,
    userId: string,
    update: QaAdminUserUpdate,
  ): Promise<RemoteResult<QaAdminUserDetail>>;
  deleteUser(
    token: string,
    userId: string,
    deleteConversations: boolean,
    expectedConversations: number,
  ): Promise<RemoteResult<number>>;
  /**
   * Accounts that asked for a password reset from the sign-in screen, newest
   * first. Reading takes `users.read`; answering one takes `users.manage`.
   */
  passwordResetRequests(
    token: string,
  ): Promise<RemoteResult<readonly QaPasswordResetRequest[]>>;
  /**
   * Answer one request: set that account's new password and drop its row. The
   * account's live sessions end with the token-version bump.
   */
  resetPassword(
    token: string,
    userId: string,
    password: string,
  ): Promise<RemoteResult<QaAdminUserDetail>>;
  conversations(
    token: string,
    query: QaConversationQuery,
    cursor: string | null,
    limit: number | null,
    signal?: AbortSignal,
  ): Promise<RemoteResult<QaAdminPage<QaConversationSummary>>>;
  conversation(
    token: string,
    conversationId: string,
  ): Promise<RemoteResult<QaConversationDetail>>;
  /**
   * Remove the conversation from the deployment, stored logs included. Only an
   * administrator may call it; the sidebar's own delete is unrelated.
   */
  deleteConversation(
    token: string,
    conversationId: string,
  ): Promise<RemoteResult<QaConversationDeletion>>;
  feedback(
    token: string,
    query: QaFeedbackQuery,
    cursor: string | null,
    limit: number | null,
  ): Promise<RemoteResult<QaAdminPage<QaFeedbackRow>>>;
  /** The signed-in user's own verdict on one of their assistant messages. */
  rateMessage(
    token: string,
    conversationId: string,
    messageId: string,
    input: QaMessageFeedbackInput,
  ): Promise<RemoteResult<QaMessageFeedback>>;
  reviewQueue(
    token: string,
    cursor: string | null,
    limit: number | null,
    signal?: AbortSignal,
  ): Promise<RemoteResult<QaAdminPage<QaReviewQueueRow>>>;
  queueConversation(
    token: string,
    conversationId: string,
    messageId: string | null,
  ): Promise<RemoteResult<QaReviewQueueItem>>;
  saveReview(
    token: string,
    input: QaConversationReviewInput,
  ): Promise<RemoteResult<QaConversationReview>>;
  metrics(
    token: string,
    signal?: AbortSignal,
  ): Promise<RemoteResult<QaQualityMetrics>>;
  audit(
    token: string,
    query: QaAuditQuery,
    cursor: string | null,
    limit: number | null,
  ): Promise<RemoteResult<QaAdminPage<QaAdminAuditEvent>>>;
  /**
   * Skill files an administrator may edit: the deployment's shared store, or
   * one named account's own. These are the same files the owner edits from
   * their settings dialog, opened here with the authorization to leave a mark
   * the owner sees.
   */
  skills(
    token: string,
    scope: QaAdminSkillScope,
  ): Promise<RemoteResult<QaAdminSkillsView>>;
  skill(
    token: string,
    scope: QaAdminSkillScope,
    name: string,
  ): Promise<RemoteResult<QaSkillDocument>>;
  saveSkill(
    token: string,
    scope: QaAdminSkillScope,
    name: string | null,
    input: QaSkillDraftInput,
  ): Promise<RemoteResult<QaSkillDocument>>;
  deleteSkill(
    token: string,
    scope: QaAdminSkillScope,
    name: string,
    expectedRevision: string | null,
  ): Promise<RemoteResult<QaSkillRemoval>>;
  validateSkill(
    token: string,
    scope: QaAdminSkillScope,
    name: string | null,
    input: QaSkillDraftInput,
  ): Promise<RemoteResult<QaSkillValidation>>;
  skillTools(
    token: string,
    scope: QaAdminSkillScope,
  ): Promise<RemoteResult<readonly QaSkillToolDescriptor[]>>;
  /**
   * What the domain experts remembered.
   *
   * The namespaces come from the experts' own definitions, so a namespace the
   * console can list is one an expert claims; `memory.read` opens the list and
   * `memory.manage` the corrections.
   */
  memoryScopes(
    token: string,
  ): Promise<RemoteResult<readonly QaExpertMemoryScope[]>>;
  memoryRecords(
    token: string,
    namespace: string,
    query: string,
    limit: number | null,
    offset: number,
  ): Promise<RemoteResult<QaExpertMemoryPage>>;
  correctMemory(
    token: string,
    namespace: string,
    key: string,
    draft: QaExpertMemoryDraft,
  ): Promise<RemoteResult<QaExpertMemoryRecord>>;
  publishMemory(
    token: string,
    namespace: string,
    key: string,
    draft: QaExpertMemoryPublicationDraft,
  ): Promise<RemoteResult<QaExpertMemoryRecord>>;
  forgetMemory(
    token: string,
    namespace: string,
    keys: readonly string[],
  ): Promise<RemoteResult<number>>;
  wipeMemory(
    token: string,
    namespace: string,
    expectedRecords: number | null,
  ): Promise<RemoteResult<number>>;
}

/**
 * Browser file-upload service (`ctx.fileUpload`), described structurally on
 * purpose: files do not ride the prompt inline the way images do, they are
 * staged through the Host upload route and cited by receipt. The QA bundle
 * must not link the upload package — a deployment may not serve it — so the
 * service is read off the context at send time and this is the only shape the
 * surface relies on.
 */
export interface QaFileUpload {
  upload(
    sessionId: string,
    data: Blob | Uint8Array,
    name?: string,
    signal?: AbortSignal,
  ): Promise<
    | {
        readonly ok: true;
        readonly value: {
          readonly receiptId: string;
          readonly file: {
            readonly attachmentId: string;
            readonly name: string;
            readonly bytes: number;
          };
        };
      }
    | { readonly ok: false; readonly error: unknown }
  >;
}

export interface QaSourceApi {
  documentWorkflowStatus?(
    token: string,
    sessionId: string,
    workflowId: string,
  ): Promise<RemoteResult<QaDocumentWorkflowStatus>>;
  approveDocumentWorkflow?(
    token: string,
    sessionId: string,
    workflowId: string,
    revision: number,
    sha256: string,
  ): Promise<RemoteResult<QaDocumentWorkflowStatus>>;
  readWorkspaceFileChunk?(
    token: string,
    sessionId: string,
    path: string,
    offset: number,
    version: string | null,
    sha256Prefix?: string,
  ): Promise<RemoteResult<QaWorkspaceFileChunk>>;
  sources(
    token: string,
    sessionId: string,
  ): Promise<
    | { readonly ok: true; readonly value: readonly QaTurnSources[] }
    | { readonly ok: false; readonly error: unknown }
  >;
  readSourceFile(
    token: string,
    sessionId: string,
    sourcePath: string,
    selection?: QaSpreadsheetPreviewSelection,
  ): Promise<
    | { readonly ok: true; readonly value: QaSourceFilePreview }
    | { readonly ok: false; readonly error: unknown }
  >;
  readSourceImage?(
    token: string,
    sessionId: string,
    sourcePath: string,
    imagePath: string,
  ): Promise<RemoteResult<string>>;
  /** One directory of the chat's own workspace, for the files panel. */
  listWorkspaceFiles(
    token: string,
    sessionId: string,
    path: string,
  ): Promise<
    | { readonly ok: true; readonly value: QaWorkspaceListing }
    | { readonly ok: false; readonly error: unknown }
  >;
  /** One file of that workspace: decoded text, or bytes when it is binary. */
  readWorkspaceFile(
    token: string,
    sessionId: string,
    path: string,
  ): Promise<
    | { readonly ok: true; readonly value: QaWorkspaceFile }
    | { readonly ok: false; readonly error: unknown }
  >;
  /**
   * A Word document of that workspace rendered as PDF by the deployment's
   * document pipeline; the panel shows the PDF the browser already knows how
   * to draw instead of uploading the bytes anywhere.
   */
  previewWorkspaceDocument(
    token: string,
    sessionId: string,
    path: string,
    selection?: QaSpreadsheetPreviewSelection,
  ): Promise<
    | { readonly ok: true; readonly value: QaDocumentPreview }
    | { readonly ok: false; readonly error: unknown }
  >;
}

/**
 * The slash half of the Host namespace. The catalog comes back already cut
 * down by the deployment policy and the chat's role; `execute` takes the raw
 * line, because admission re-derives the name from it rather than trusting
 * anything the browser says about which entry it means.
 */
export interface QaSlashApi {
  catalog(
    token: string,
    sessionId: string,
  ): Promise<RemoteResult<QaSlashCatalog>>;
  execute(
    token: string,
    sessionId: string,
    line: string,
    attachments: readonly QaSlashSubmitAttachment[],
    modes?: readonly import("../shared/answer-modes.js").QaAnswerMode[],
  ): Promise<RemoteResult<QaSlashExecution>>;
}

export interface QaAnswerModesApi {
  prepare(
    token: string,
    sessionId: string,
    requestId: string,
    modes: readonly import("../shared/answer-modes.js").QaAnswerMode[],
  ): Promise<RemoteResult<boolean>>;
}

/** A source API with the account token already bound at the call site. */
export type QaBoundSourceApi = {
  readWorkspaceFileChunk?(
    sessionId: string,
    path: string,
    offset: number,
    version: string | null,
    sha256Prefix?: string,
  ): Promise<RemoteResult<QaWorkspaceFileChunk>>;
  sources(
    sessionId: string,
  ): Promise<
    | { readonly ok: true; readonly value: readonly QaTurnSources[] }
    | { readonly ok: false; readonly error: unknown }
  >;
  readSourceFile(
    sessionId: string,
    sourcePath: string,
    selection?: QaSpreadsheetPreviewSelection,
  ): Promise<
    | { readonly ok: true; readonly value: QaSourceFilePreview }
    | { readonly ok: false; readonly error: unknown }
  >;
  readSourceImage?(
    sessionId: string,
    sourcePath: string,
    imagePath: string,
  ): Promise<RemoteResult<string>>;
  listWorkspaceFiles(
    sessionId: string,
    path: string,
  ): Promise<
    | { readonly ok: true; readonly value: QaWorkspaceListing }
    | { readonly ok: false; readonly error: unknown }
  >;
  readWorkspaceFile(
    sessionId: string,
    path: string,
  ): Promise<
    | { readonly ok: true; readonly value: QaWorkspaceFile }
    | { readonly ok: false; readonly error: unknown }
  >;
  previewWorkspaceDocument(
    sessionId: string,
    path: string,
    selection?: QaSpreadsheetPreviewSelection,
  ): Promise<
    | { readonly ok: true; readonly value: QaDocumentPreview }
    | { readonly ok: false; readonly error: unknown }
  >;
};

/**
 * Approval remotes of this plugin's namespace. Read-only listing plus the one
 * write: the operator's answer to a parked tool call.
 */
export interface QaApprovalApi {
  pendingApprovals(
    token: string,
    sessionId: string,
  ): Promise<
    | { readonly ok: true; readonly value: readonly QaPendingApproval[] }
    | { readonly ok: false; readonly error: unknown }
  >;
  answerApproval(
    token: string,
    sessionId: string,
    requestId: string,
    decision: QaApprovalDecision,
  ): Promise<
    | { readonly ok: true; readonly value: boolean }
    | { readonly ok: false; readonly error: unknown }
  >;
}

/**
 * Question remotes of this plugin's namespace: the parked `ask_user_question`
 * requests of one chat, the operator's answers, and closing one unanswered.
 */
export interface QaQuestionApi {
  pendingQuestions(
    token: string,
    sessionId: string,
  ): Promise<
    | { readonly ok: true; readonly value: readonly QaPendingQuestion[] }
    | { readonly ok: false; readonly error: unknown }
  >;
  answerQuestion(
    token: string,
    sessionId: string,
    requestId: string,
    answers: readonly QaQuestionAnswerItem[],
  ): Promise<
    | { readonly ok: true; readonly value: boolean }
    | { readonly ok: false; readonly error: unknown }
  >;
  cancelQuestion(
    token: string,
    sessionId: string,
    requestId: string,
  ): Promise<
    | { readonly ok: true; readonly value: boolean }
    | { readonly ok: false; readonly error: unknown }
  >;
}

/**
 * Personal-skill remotes of this plugin's namespace. The browser names a
 * skill, never a directory: the account token behind the call decides where
 * that name resolves.
 */
export interface QaSkillApi {
  skillsList(
    token: string,
  ): Promise<RemoteResult<{ readonly skills: readonly QaSkillSummary[] }>>;
  skillsGet(
    token: string,
    name: string,
  ): Promise<RemoteResult<QaSkillDocument>>;
  skillsCreate(
    token: string,
    input: QaSkillDraftInput,
  ): Promise<RemoteResult<QaSkillDocument>>;
  skillsUpdate(
    token: string,
    name: string,
    input: QaSkillDraftInput,
  ): Promise<RemoteResult<QaSkillDocument>>;
  skillsRemove(
    token: string,
    name: string,
    expectedRevision: string | null,
  ): Promise<RemoteResult<QaSkillRemoval>>;
  skillsTools(
    token: string,
  ): Promise<
    RemoteResult<{ readonly tools: readonly QaSkillToolDescriptor[] }>
  >;
  skillsValidate(
    token: string,
    name: string | null,
    input: QaSkillDraftInput,
  ): Promise<RemoteResult<QaSkillValidation>>;
}

/** The skill API with the account token already bound at the call site. */
export interface QaBoundSkillApi {
  list(): Promise<RemoteResult<readonly QaSkillSummary[]>>;
  get(name: string): Promise<RemoteResult<QaSkillDocument>>;
  create(input: QaSkillDraftInput): Promise<RemoteResult<QaSkillDocument>>;
  update(
    name: string,
    input: QaSkillDraftInput,
  ): Promise<RemoteResult<QaSkillDocument>>;
  remove(
    name: string,
    expectedRevision: string | null,
  ): Promise<RemoteResult<QaSkillRemoval>>;
  tools(): Promise<RemoteResult<readonly QaSkillToolDescriptor[]>>;
  validate(
    name: string | null,
    input: QaSkillDraftInput,
  ): Promise<RemoteResult<QaSkillValidation>>;
}

/**
 * Outcome of one integration-token operation as the settings page sees it:
 * the value, or the audience-safe copy for the refusal. The page renders the
 * copy and never has to know a reason code.
 */
export type QaIntegrationTokenResult<Value> =
  | { readonly ok: true; readonly value: Value }
  | { readonly ok: false; readonly error: string };

/** The integration-token section with the account token bound at the call site. */
export interface QaIntegrationTokenApi {
  readonly historyStorageKey?: string;
  setFolder?(
    tokenId: string,
    folder: import("../types/accounts.js").QaHistoryFolderTarget | null,
  ): Promise<QaIntegrationTokenResult<null>>;
  /**
   * Whether this deployment can mint at all. A token is a credential for the
   * HTTP API, so when that API is off the page explains the state instead of
   * offering a button that only ever refuses — while listing and revoking stay
   * available, because a credential has to remain revocable.
   */
  readonly canCreate: boolean;
  list(): Promise<QaIntegrationTokenResult<readonly QaServiceTokenSummary[]>>;
  create(
    input: QaServiceTokenCreateInput,
  ): Promise<QaIntegrationTokenResult<QaIssuedServiceToken>>;
  revoke(tokenId: string): Promise<QaIntegrationTokenResult<null>>;
  setClarifications?(
    tokenId: string,
    allowed: boolean,
  ): Promise<QaIntegrationTokenResult<null>>;
}

/** Account remotes exposed by the plugin's own typert namespace. */
export interface QaAccountsApi {
  accountsSetServiceTokenHistoryFolder?(
    token: string,
    tokenId: string,
    folder: import("../types/accounts.js").QaHistoryFolderTarget | null,
  ): Promise<RemoteResult<{ readonly updated: boolean }>>;
  accountsSetServiceTokenClarifications?(
    token: string,
    tokenId: string,
    allowed: boolean,
  ): Promise<RemoteResult<{ readonly updated: boolean }>>;
  accountsOidcStart?(): Promise<
    RemoteResult<import("../types.js").QaOidcStart>
  >;
  accountsOidcSilentStart?(
    token: string,
  ): Promise<RemoteResult<import("../types.js").QaOidcStart>>;
  accountsOidcRefresh?(token: string): Promise<RemoteResult<QaAccountSession>>;
  accountsOidcComplete?(
    handoff: string,
    completionKey: string,
  ): Promise<RemoteResult<QaAccountSession>>;
  accountsOidcLogout?(token: string): Promise<RemoteResult<string | null>>;
  chatVisible?(
    token: string,
  ): Promise<
    RemoteResult<readonly import("../chat-sharing/types.js").QaChatAccess[]>
  >;
  accountsWhoami(token: string): Promise<RemoteResult<QaWhoamiResult>>;
  accountsLogin(
    email: string,
    password: string,
  ): Promise<RemoteResult<QaAccountSession>>;
  accountsRegister(
    email: string,
    password: string,
  ): Promise<RemoteResult<QaAccountSession>>;
  accountsClaimSessions(
    token: string,
    sessionIds: readonly string[],
  ): Promise<RemoteResult<QaClaimResult>>;
  accountsOwnedSessions(
    token: string,
  ): Promise<
    RemoteResult<import("../types/accounts.js").QaOwnedSessionsResult>
  >;
  accountsListOwnership(
    token: string,
  ): Promise<RemoteResult<{ readonly entries: readonly QaOwnershipEntry[] }>>;
  /** Replace the caller's own self-declared profile; the token is the identity. */
  accountsUpdateProfile(
    token: string,
    input: QaAccountProfileInput,
  ): Promise<RemoteResult<QaAccountUserPublic>>;
  /** Replace the caller's own starter buttons; the token is the identity. */
  accountsUpdateStarters(
    token: string,
    input: QaAccountStartersInput,
  ): Promise<RemoteResult<QaAccountUserPublic>>;
  /**
   * Replace the caller's own notification channels; the token is the identity.
   * The stand's switches are applied when a notice is planned, not here, so
   * this write can only ever narrow what the deployment allows.
   */
  accountsUpdateNotifications(
    token: string,
    input: QaAccountNotificationsInput,
  ): Promise<RemoteResult<QaAccountUserPublic>>;
  /**
   * Replace the caller's own password. The answer carries a fresh token: the
   * write bumps the account's token version, so without it the browser that
   * made the change would sign itself out.
   */
  accountsChangePassword(
    token: string,
    currentPassword: string,
    nextPassword: string,
  ): Promise<RemoteResult<QaAccountSession>>;
  /**
   * File a forgotten-password request for the operator queue. The answer is
   * the same for every address, so it reveals nothing about the account.
   */
  accountsRequestPasswordReset(
    email: string,
  ): Promise<RemoteResult<{ readonly accepted: true }>>;
  /** The caller's own integration tokens; never a secret. */
  accountsListServiceTokens(token: string): Promise<
    RemoteResult<{
      readonly tokens: readonly QaServiceTokenSummary[];
    }>
  >;
  /** Mint one integration token for the caller; the plaintext comes back once. */
  accountsCreateServiceToken(
    token: string,
    input: QaServiceTokenCreateInput,
  ): Promise<RemoteResult<QaIssuedServiceToken>>;
  /** Revoke one of the caller's own integration tokens. */
  accountsRevokeServiceToken(
    token: string,
    tokenId: string,
  ): Promise<RemoteResult<{ readonly revoked: boolean }>>;
}

/** One button above an empty composer: what it reads and what it sends. */
export type QaQuickQuestion = QaAccountStarter;

/** Result shape every generated remote call resolves to. */
export type RemoteResult<Value> =
  | { readonly ok: true; readonly value: Value }
  | { readonly ok: false; readonly error: unknown };

export interface QaChatCodeSourceApi {
  read(
    token: string,
    sessionId: string,
  ): Promise<
    RemoteResult<import("../types/code-sources.js").QaChatCodeSources>
  >;
  select(
    token: string,
    sessionId: string,
    source: string | null,
  ): Promise<
    RemoteResult<import("../types/code-sources.js").QaChatCodeSources>
  >;
}

/** Minimal persistence contract; backed by `window.localStorage` in the app. */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** The state projected while no QA chat is bound (route inactive or booting). */
export const QA_SESSION_IDLE_STATE: QaSessionState = Object.freeze({
  phase: "idle",
  sessionId: null,
  // Reserved for "no chat": the controller's chat identities come from a
  // sequence that starts at 1, so this snapshot never collides with one.
  chatKey: 0,
  messages: Object.freeze([]),
  pendingMessage: null,
  error: null,
  compatibilityReadOnly: false,
  canSend: false,
  canStop: false,
  queue: Object.freeze([]),
  canEditQueue: false,
  chatsRevision: 0,
  sources: Object.freeze([]),
  sourcesComplete: true,
  incompleteSourceOrigins: undefined,
  viewingSubagent: null,
  approvals: Object.freeze([]),
  questions: Object.freeze([]),
  // No send was held back: the ceiling only speaks when a question reaches for
  // a place that is already taken.
  requestQueue: null,
  // Idle means no chat, so there is nothing for a slash line to act on; the
  // controller fills this in once a session binds.
  slash: Object.freeze({
    enabled: false,
    state: "idle",
    entries: Object.freeze([]),
    commandSurface: "unavailable",
    deniedSkills: Object.freeze([]),
    error: null,
    reopen: 0,
  }),
});
