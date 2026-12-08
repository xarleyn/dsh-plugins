import type { ToolDefinition, ToolRunContext } from "@deepseek-ai/dsh-tools";
import { BITRIX_OPERATIONS } from "../../src/providers/bitrix24/catalog.js";
import { CONFLUENCE_OPERATIONS } from "../../src/providers/confluence/catalog.js";
import { DIRECTUS_OPERATIONS } from "../../src/providers/directus/catalog.js";
import { GITLAB_OPERATIONS } from "../../src/providers/gitlab/catalog.js";
import { JIRA_OPERATIONS } from "../../src/providers/jira/catalog.js";
import { TEAMCITY_OPERATIONS } from "../../src/providers/teamcity/catalog.js";
import { TESTIT_OPERATIONS } from "../../src/providers/testit/catalog.js";
import { WEBLATE_OPERATIONS } from "../../src/providers/weblate/catalog.js";
import { createIntegrationTools } from "../../src/tools.js";

/** Minimal valid arguments per tool, so the sweep reaches the executor. */
const MINIMAL_ARGS: Readonly<Record<string, Record<string, unknown>>> = {
  bitrix_search_crm: { entityTypeId: 2 },
  bitrix_get_crm_item: { entityTypeId: 2, id: 1 },
  bitrix_get_crm_fields: { entityTypeId: 2 },
  bitrix_get_crm_funnels: { entityTypeId: 2 },
  bitrix_get_crm_statuses: { entityId: "DEAL_STAGE" },
  bitrix_get_crm_activities: {},
  bitrix_get_crm_activity: { id: 1 },
  bitrix_get_crm_timeline: { entityTypeId: 2, entityId: 1 },
  bitrix_get_crm_stage_history: { entityTypeId: 2 },
  bitrix_get_crm_product_rows: { ownerType: "D", ownerId: 1 },
  bitrix_find_crm_duplicates: { type: "PHONE", values: ["+79161234567"] },
  bitrix_get_crm_requisites: { entityTypeId: 3, entityId: 1 },
  bitrix_get_call_transcript: { activityId: 1 },
  bitrix_get_current_user: {},
  bitrix_search_users: { query: "Иван" },
  bitrix_get_departments: {},
  bitrix_get_user_fields: {},
  bitrix_search_chats: { query: "договор" },
  bitrix_get_chat_messages: { dialogId: "chat1" },
  bitrix_search_chat_messages: { dialogId: "chat1" },
  bitrix_get_recent_chats: {},
  bitrix_search_chat_users: { query: "Иван" },
  bitrix_find_chat: { entityType: "CRM", entityId: "DEAL|1663" },
  bitrix_get_chat_participants: { chatId: 1 },
  bitrix_get_chat_user_data: { users: [1] },
  bitrix_get_openline_dialog: { dialogId: "chat1" },
  bitrix_get_openline_history: { sessionId: 1 },
  bitrix_search_tasks: {},
  bitrix_get_task: { taskId: 1 },
  bitrix_get_task_history: { taskId: 1 },
  bitrix_get_task_results: { taskId: 1 },
  bitrix_get_task_elapsed_time: { taskId: 1 },
  bitrix_get_calendar_events: {},
  bitrix_get_calendar_accessibility: {
    users: [1],
    from: "2026-09-01",
    to: "2026-09-02",
  },
  bitrix_search_files: { query: "презентация" },
  bitrix_get_file: { id: 1 },
  bitrix_get_drives: {},
  bitrix_get_storage_items: { storageId: 1 },
  bitrix_get_folder_items: { folderId: 1 },
  confluence_connection_get: {},
  confluence_search: {},
  confluence_get_page: { pageId: "123456" },
  confluence_get_page_comments: { pageId: "123456" },
  confluence_get_page_attachments: { pageId: "123456" },
  confluence_get_page_versions: { pageId: "123456" },
  confluence_get_space: { space: "ENG" },
  confluence_list_spaces: {},
  gitlab_connection_get: {},
  gitlab_projects_list: {},
  gitlab_project_get: { project: 12 },
  gitlab_repository_tree: { project: 12 },
  gitlab_repository_file_get: { project: 12, path: "README.md" },
  gitlab_commits_list: { project: 12 },
  gitlab_commit_get: { project: 12, sha: "0123456789" },
  gitlab_compare: { project: 12, from: "main", to: "release" },
  gitlab_search: { query: "timeout", scope: "projects" },
  gitlab_issues_list: {},
  gitlab_issue_get: { project: 12, iid: 5 },
  gitlab_issue_notes_list: { project: 12, iid: 5 },
  gitlab_merge_requests_list: {},
  gitlab_merge_request_get: { project: 12, iid: 7 },
  gitlab_merge_request_changes_get: { project: 12, iid: 7 },
  gitlab_merge_request_discussions_list: { project: 12, iid: 7 },
  gitlab_merge_request_approvals_get: { project: 12, iid: 7 },
  gitlab_merge_request_pipelines_list: { project: 12, iid: 7 },
  gitlab_pipelines_list: { project: 12 },
  gitlab_pipeline_get: { project: 12, pipelineId: 3 },
  gitlab_pipeline_jobs_list: { project: 12, pipelineId: 3 },
  gitlab_job_get: { project: 12, jobId: 4 },
  gitlab_job_log_get: { project: 12, jobId: 4 },
  teamcity_connection_get: {},
  teamcity_projects: {},
  teamcity_build_configs: {},
  teamcity_builds: {},
  teamcity_build: { buildId: 5 },
  teamcity_build_changes: { buildId: 5 },
  teamcity_build_failures: { buildId: 5 },
  teamcity_build_log: { buildId: 5 },
  teamcity_queue: {},
  teamcity_investigations: {},
  teamcity_agents: {},
  teamcity_artifacts: { buildId: 5 },
  teamcity_artifact_text: { buildId: 5, path: "out/report.txt" },
  jira_get_current_user: {},
  jira_search_issues: { query: "payment timeout" },
  jira_get_issue: { issueKey: "PROJ-123" },
  jira_get_issue_comments: { issueKey: "PROJ-123" },
  jira_get_issue_attachments: { issueKey: "PROJ-123" },
  jira_get_available_transitions: { issueKey: "PROJ-123" },
  jira_get_project: { projectKey: "PROJ" },
  jira_get_fields: {},
  testit_connection_get: {},
  testit_projects: {},
  testit_project_get: { projectId: "11111111-1111-1111-1111-111111111111" },
  testit_sections: { projectId: "11111111-1111-1111-1111-111111111111" },
  testit_work_items: { projectId: "11111111-1111-1111-1111-111111111111" },
  testit_work_item_get: { workItemId: "22222222-2222-2222-2222-222222222222" },
  testit_work_item_history: {
    workItemId: "22222222-2222-2222-2222-222222222222",
  },
  testit_work_item_comments: {
    workItemId: "22222222-2222-2222-2222-222222222222",
  },
  testit_work_item_test_results: {
    workItemId: "22222222-2222-2222-2222-222222222222",
  },
  testit_test_plans: { projectId: "11111111-1111-1111-1111-111111111111" },
  testit_test_plan_get: { testPlanId: "33333333-3333-3333-3333-333333333333" },
  testit_test_plan_summary: {
    testPlanId: "33333333-3333-3333-3333-333333333333",
  },
  testit_test_runs: { projectId: "11111111-1111-1111-1111-111111111111" },
  testit_test_run_get: { testRunId: "44444444-4444-4444-4444-444444444444" },
  testit_test_run_results: {
    testRunId: "44444444-4444-4444-4444-444444444444",
  },
  testit_test_result_get: {
    testResultId: "55555555-5555-5555-5555-555555555555",
  },
  testit_test_result_attachments: {
    testResultId: "55555555-5555-5555-5555-555555555555",
  },
  testit_attachment_metadata: {
    attachmentId: "66666666-6666-6666-6666-666666666666",
  },
  testit_attachment_text: {
    attachmentId: "66666666-6666-6666-6666-666666666666",
  },
  testit_auto_tests: { projectId: "11111111-1111-1111-1111-111111111111" },
  testit_auto_test_get: { autoTestId: "77777777-7777-7777-7777-777777777777" },
  testit_configurations: {
    projectId: "11111111-1111-1111-1111-111111111111",
  },
  weblate_connection_get: {},
  weblate_projects_list: {},
  weblate_project_get: { project: "app" },
  weblate_project_statistics_get: { project: "app" },
  weblate_components_list: { project: "app" },
  weblate_component_get: { project: "app", component: "frontend" },
  weblate_component_statistics_get: { project: "app", component: "frontend" },
  weblate_translations_list: { project: "app", component: "frontend" },
  weblate_translation_get: {
    project: "app",
    component: "frontend",
    language: "de",
  },
  weblate_translation_statistics_get: {
    project: "app",
    component: "frontend",
    language: "de",
  },
  weblate_units_search: {
    project: "app",
    component: "frontend",
    language: "de",
  },
  weblate_units_find: {},
  weblate_unit_get: { unitId: 18219 },
  weblate_unit_comments_list: { unitId: 18219 },
  weblate_unit_suggestions_list: { unitId: 18219 },
  weblate_failing_units_list: { project: "app" },
  weblate_changes_list: { project: "app" },
  weblate_screenshots_list: {},
  weblate_screenshot_get: { screenshotId: 3 },
  directus_collections_list: { instance: "demo" },
  directus_items_list: { instance: "demo", collection: "demo_records" },
  directus_item_get: { instance: "demo", collection: "demo_records", id: 1 },
  directus_items_count: { instance: "demo", collection: "demo_records" },
  directus_items_scan: {},
  directus_items_scan_start: {
    instance: "demo",
    collection: "demo_records",
    filters: [{ field: "id", op: "eq", value: 1 }],
  },
  directus_file_get: {
    instance: "demo",
    collection: "demo_records",
    id: 1,
    field: "file",
  },
};

function buildTools(options: {
  readonly owned: boolean;
  readonly reviewerSessionId?: string;
}) {
  const operations: string[] = [];
  const broker = {
    call: async (
      principal: { readonly userId: string },
      request: { readonly operation: string },
    ) => {
      operations.push(`${principal.userId}:${request.operation}`);
      return {
        provider: "acme",
        operation: request.operation,
        data:
          request.operation === "items.list"
            ? { items: [], nextOffset: null }
            : {},
      };
    },
  };
  const tools = createIntegrationTools({
    broker: broker as never,
    principalForSession: (sessionId) =>
      options.owned && sessionId === "owned" ? { userId: "alice" } : undefined,
    reviewerSourceForTool: (sessionId) =>
      sessionId === options.reviewerSessionId ? "owned" : undefined,
  }) as readonly ToolDefinition[];
  return { operations, tools };
}

function context(sessionId: string): ToolRunContext {
  return {
    agent: {
      session: {
        header: { id: sessionId },
        snapshotEvents: () => [
          {
            type: "tool/result",
            surfaceOp: "append",
            data: {
              message: { isError: false },
              meta: {
                kind: "directus-scan-v1",
                sessionId,
                owner: "alice",
                query: {
                  instance: "demo",
                  collection: "demo_records",
                  filters: [{ field: "id", op: "eq", value: 2 }],
                },
                nextOffset: 25,
                rowsRead: 25,
                scanLimited: false,
              },
            },
          },
        ],
      },
    },
    signal: new AbortController().signal,
  } as unknown as ToolRunContext;
}

describe("model-visible integration tools", () => {
  it("routes verified Reviewer reads through the source session only for Jira and Confluence", async () => {
    const reviewer = context("reviewer");
    const { operations, tools } = buildTools({
      owned: true,
      reviewerSessionId: "reviewer",
    });
    for (const name of ["jira_get_issue", "confluence_get_page"]) {
      const tool = tools.find((entry) => entry.name === name)!;
      await tool.execute(MINIMAL_ARGS[name]!, reviewer);
      await expect(
        tool.execute(MINIMAL_ARGS[name]!, context("unbound-child")),
      ).rejects.toThrow("Session is not bound to a QA user");
    }
    const unrelated = tools.find(
      (entry) => entry.name === "gitlab_connection_get",
    )!;
    await expect(unrelated.execute({}, reviewer)).rejects.toThrow(
      "Session is not bound to a QA user",
    );
    expect(operations).toEqual(["alice:issues.get", "alice:pages.get"]);
  });

  it("contains no principal or secret selector fields", () => {
    const { tools } = buildTools({ owned: true });
    const schema = JSON.stringify(tools);
    for (const forbidden of [
      "userId",
      "ownerUserId",
      "credentialId",
      "accessToken",
      "refreshToken",
      "secretId",
    ]) {
      expect(schema).not.toContain(forbidden);
    }
  });

  it("fails closed for an unowned or delegated session, on every tool", async () => {
    const { tools, operations } = buildTools({ owned: false });
    expect(tools.length).toBeGreaterThan(0);
    for (const tool of tools) {
      const args = MINIMAL_ARGS[tool.name];
      expect(args, `${tool.name} has no minimal arguments`).toBeDefined();
      await expect(
        tool.execute(args as never, context("child-unowned")),
      ).rejects.toMatchObject({ code: "PrincipalNotResolved" });
    }
    expect(operations).toEqual([]);
  });

  it("routes every tool to a catalog operation under the session's principal", async () => {
    const { tools, operations } = buildTools({ owned: true });
    for (const tool of tools) {
      const args = MINIMAL_ARGS[tool.name];
      await expect(
        tool.execute(args as never, context("owned")),
      ).resolves.toBeDefined();
    }
    const called = operations.map((entry) => entry.split(":")[1] as string);
    expect(called).toHaveLength(tools.length);
    for (const operation of called) {
      expect(
        BITRIX_OPERATIONS[operation] ??
          CONFLUENCE_OPERATIONS[operation] ??
          GITLAB_OPERATIONS[operation] ??
          TEAMCITY_OPERATIONS[operation] ??
          JIRA_OPERATIONS[operation] ??
          TESTIT_OPERATIONS[operation] ??
          WEBLATE_OPERATIONS[operation] ??
          DIRECTUS_OPERATIONS[operation as keyof typeof DIRECTUS_OPERATIONS],
        operation,
      ).toBeDefined();
    }
    expect(operations.every((entry) => entry.startsWith("alice:"))).toBe(true);
  });
});
