import { DEFAULT_QA_ATTACHMENT_EXTENSIONS } from "../attachment-rules.js";
import { EMPTY_CODE_SOURCES } from "@yadsh/dsh-plugin-kit/code-sources";
import { DEFAULT_FORM_POLICY } from "../forms/schema.js";
import { QA_PROFILE_DEFAULT_INSTRUCTIONS_MAX } from "../profile.js";
import { DEFAULT_QA_PROVENANCE_RETENTION } from "../provenance/retention.js";
import {
  QA_SKILL_DEFAULT_RELATIVE_ROOT,
  QA_SKILL_FILE_MAX_BYTES,
} from "../personal-skills/skill-format.js";
import { DEFAULT_THINKING_PHRASES } from "../thinking-phrases.js";
import { DEFAULT_USAGE_GUIDE } from "../shared/usage-guide.js";
import { DEFAULT_QA_FILE_WRITE_POLICY } from "../shared/file-write-policy.js";
import { QA_QUESTION_TIMEOUT_DEFAULT_MINUTES } from "../shared/question-timing.js";
import { DEFAULT_TOOL_LOOP_RULES } from "../shared/tool-loop-rules.js";
import type { ResolvedQaSurfaceConfig } from "../types.js";

/** The canonical resolved config; every domain resolver defaults from it. */
export const DEFAULT_QA_SURFACE_CONFIG: ResolvedQaSurfaceConfig = Object.freeze(
  {
    codeSources: EMPTY_CODE_SOURCES,
    forms: DEFAULT_FORM_POLICY,
    enabled: true,
    route: Object.freeze({ path: "/qa", matchChildren: true }),
    branding: Object.freeze({
      title: "Помощник",
      subtitle: "",
      welcomeMessage: "Чем могу помочь?",
      usageGuideMarkdown: DEFAULT_USAGE_GUIDE,
      placeholder: "Задайте вопрос…",
      logoUrl: null,
      disclaimer:
        "Диалоги могут быть видны другим пользователям сервера и используются для улучшения качества ответов.",
    }),
    session: Object.freeze({
      policy: "browser-persistent",
      storageKey: "dsh-qa-surface.session",
      cwd: null,
      workspaceId: null,
      fixedSessionId: null,
      agentPreset: null,
      provider: null,
      model: null,
      reasoningEffort: null,
      modelReplacements: Object.freeze([]),
      maxActiveRequests: 0,
    }),
    ui: Object.freeze({
      showHeader: true,
      showReset: false,
      showStop: true,
      showTimestamps: false,
      showToolActivity: false,
      showReasoning: false,
      renderMarkdown: true,
      minContentWidth: 650,
      showSessionList: false,
      subagentCodenames: true,
    }),
    suggestedQuestions: Object.freeze([
      "Что ты умеешь?",
      "С чего начать?",
      "Помоги разобраться с ошибкой",
    ]),
    thinkingPhrases: DEFAULT_THINKING_PHRASES,
    interaction: Object.freeze({
      // Fail closed: a deployment that wants the operator to answer a composed
      // tool gate's `ask` opts in with `interactive`.
      approvals: "blocked",
      questions: "unsupported",
      questionTimeoutMinutes: QA_QUESTION_TIMEOUT_DEFAULT_MINUTES,
    }),
    lockdown: Object.freeze({
      enabled: true,
      enforceFixedAgentPreset: true,
      enforceFixedWorkspace: true,
      enforceFixedModel: true,
      sandboxMode: "read-only",
      approvalPolicy: "never",
      permissionPreset: "qa-read-only",
      allowPermissionChanges: false,
      allowSlashCommands: false,
      allowSettingsMutation: false,
      allowSessionReset: false,
      allowSessionRename: false,
      allowSessionDelete: false,
      allowArbitrarySessionOpen: false,
      toolPolicy: Object.freeze({
        mode: "allow-list",
        allow: Object.freeze([]),
      }),
      sharedReadOnlyRoots: Object.freeze([]),
    }),
    // Slash admission is off until the deployment says otherwise: the master
    // switch above is false, and even with it on, skills admit nothing and
    // human commands admit nothing. Enabling is two explicit decisions.
    slashCommands: Object.freeze({
      enabled: false,
      skills: Object.freeze({
        mode: "allow-list" as const,
        allow: Object.freeze([]),
      }),
      commands: Object.freeze({
        mode: "deny-all" as const,
        allow: Object.freeze([]),
      }),
      palette: Object.freeze({
        enabled: true,
        fuzzySearch: true,
        maxVisible: 12,
        showDescriptions: true,
        showKindBadge: true,
      }),
      legacyDefaults: false,
    }),
    embedding: Object.freeze({ frameAncestors: null }),
    accounts: Object.freeze({
      localLogin: true,
      oidc: Object.freeze({
        enabled: false,
        issuer: "",
        clientId: "",
        clientSecretEnv: "",
        redirectUri: "",
        buttonLabel: "Войти корпоративной учётной записью",
        autoProvision: true,
        requiredRole: "",
        adminRole: "",
        reviewerRole: "",
        sessionTtlSeconds: 900,
        renewal: Object.freeze({
          enabled: false,
          refresh: true,
          silent: true,
          leewaySeconds: 120,
          maxSessionSeconds: 43_200,
          silentMaxAttempts: 3,
          silentRetrySeconds: 60,
          rotateRefreshToken: true,
        }),
      }),
      enabled: false,
      allowRegistration: true,
      sessionTtlDays: 30,
      maxAuthAttemptsPerMinute: 30,
      showOtherUsersChats: false,
      perUserWorkspace: false,
      retention: Object.freeze({
        pruneVanishedSessions: true,
        ownershipGraceHours: 24,
        sweepIntervalMinutes: 60,
      }),
      profile: Object.freeze({
        enabled: true,
        inject: true,
        identities: Object.freeze([]),
        instructionsMaxLength: QA_PROFILE_DEFAULT_INSTRUCTIONS_MAX,
      }),
      starters: Object.freeze({
        enabled: true,
      }),
      skills: Object.freeze({
        // Off, not because of an operator choice but because the canonical
        // default deployment has no accounts and no per-account directory:
        // `resolveAccounts` turns the intent back on wherever one exists.
        enabled: false,
        relativeRoot: QA_SKILL_DEFAULT_RELATIVE_ROOT,
        sharedSeed: null,
        watch: true,
        maxSkillBytes: QA_SKILL_FILE_MAX_BYTES,
        allowResourceEditing: false,
      }),
    }),
    entry: Object.freeze({
      redirectNonLoopback: true,
      cookieBootstrap: true,
    }),
    // On by default: a finished turn is the fact a tester is waiting for, and
    // the loudest channel it can use still needs the reader's own click.
    notifications: Object.freeze({
      enabled: true,
      allowOs: true,
    }),
    tools: Object.freeze({
      discoveryMode: "off" as const,
      fileWritePolicy: DEFAULT_QA_FILE_WRITE_POLICY,
      loopRules: DEFAULT_TOOL_LOOP_RULES,
      dynamicActivation: true,
      activationSkill: "qa-surface",
      activationMode: "all" as const,
      activationPresets: Object.freeze([]),
      // Empty means `docs/` inside the chat's own workspace: the layout a
      // deployment gets when it publishes documentation per chat.
      docsRoot: "",
      // Off and empty: a search reads every edition the corpus carries until a
      // stand names the one it is about.
      docsDefaultVersion: "",
      docsDefaultVersionEnabled: false,
    }),
    sources: Object.freeze({
      enabled: true,
      retention: Object.freeze({ ...DEFAULT_QA_PROVENANCE_RETENTION }),
      collect: Object.freeze({
        parentAgent: true,
        subagents: true,
        persistTurnEvent: true,
      }),
      display: Object.freeze({
        sidebar: true,
        footer: true,
        groupByKind: true,
        showDiscovered: false,
        showOriginBadges: false,
        maxInitiallyVisiblePerGroup: 8,
      }),
      webSearch: Object.freeze({
        promoteSearchResultsWithoutFetch: true,
        maxPromotedPerSearch: 5,
      }),
      dedupe: Object.freeze({
        normalizeUrls: true,
        stripTrackingParams: true,
        mergeFileRanges: true,
      }),
      filePreview: Object.freeze({
        enabled: true,
        markdownRenderedByDefault: true,
        renderFrontmatter: false,
        allowRawToggle: true,
        maxBytes: 2_000_000,
        maxMarkdownRenderBytes: 1_000_000,
        maxListingEntries: 500,
      }),
      subagents: Object.freeze({
        inheritSources: true,
        enableReportToolFallback: true,
        markIncompleteOpaqueRuns: true,
        validateReportedSources: true,
      }),
      legacy: Object.freeze({ parseAssistantSourcesBlock: false }),
    }),
    attachments: Object.freeze({
      textFiles: true,
      pastedTextLines: 200,
      maxFileBytes: 10_485_760,
      maxPending: 8,
      extensions: DEFAULT_QA_ATTACHMENT_EXTENSIONS,
    }),
    // The integration API is a network surface authenticated by an account's
    // token: a deployment opts in, and the default must never open it by
    // accident. Allow one hour for a long-running answer by default; deployments
    // can tune the budget to match their bridge and model.
    integration: Object.freeze({
      enabled: false,
      basePath: "/qa/api",
      tokenTtlDays: 90,
      requestTimeoutMs: 3_600_000,
      maxConcurrent: 4,
      requestsPerMinute: 60,
      maxRequestBytes: 33_554_432,
      maxAttachmentBytes: 10_485_760,
      maxAttachments: 8,
      // The caller publishes the answer as a ticket comment, and its own
      // contract names this size. Four thousand characters is a long comment
      // and a short answer: a longer one is cut at a paragraph boundary rather
      // than silently by the ticket system.
      maxAnswerCharacters: 4096,
    }),
    notes: Object.freeze({
      identity: Object.freeze({ enabled: true, template: "" }),
      sources: Object.freeze({
        enabled: true,
        template: "",
        fallbackTemplate: "",
      }),
      delegation: Object.freeze({ enabled: true, template: "" }),
      documents: Object.freeze({ enabled: true, template: "" }),
      sourcePriority: Object.freeze({ enabled: true, template: "" }),
    }),
  },
);
