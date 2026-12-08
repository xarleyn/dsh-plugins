import { describe, expect, it } from "vitest";
import { connectorEvidence } from "../src/adapters/connector-evidence.js";
import { collectCandidate, type CandidateSession } from "../src/candidate.js";
import { renderExpertReviewTask } from "../src/prompt.js";

const rules = [{ origin: "https://jira.example.corp", jiraProjects: ["PROJ"] }];
const candidateText =
  "PROJ-123 is resolved in release 2.0. The reconciliation summary reports 23 pending records.";
const jira = {
  key: "PROJ-123",
  url: "https://jira.example.corp/browse/PROJ-123?token=fixture-only",
  status: { name: "Resolved" },
  fixVersions: ["2.0"],
  assignee: { email: "person@example.com" },
  description:
    "The reconciliation summary reports 23 pending records.\nPassword: synthetic-fixture",
};

function fixture(
  data: object,
  options: { old?: boolean; refused?: boolean } = {},
) {
  const request = {
    type: "user/message",
    data: {
      id: "human-request",
      source: { kind: "user" },
      content: [{ type: "text", text: "Check the release." }],
    },
  };
  const events = [
    ...(options.old ? [] : [request]),
    {
      type: "tool/call",
      data: { name: "jira_get_issue", callId: "jira-call" },
    },
    {
      type: "tool/result",
      data: {
        message: { toolCallId: "jira-call", isError: options.refused },
        meta: { provider: "jira", operation: "issues.get", data },
      },
    },
    ...(options.old ? [request] : []),
    {
      type: "assistant/message",
      data: { message: { content: [{ type: "text", text: candidateText }] } },
    },
  ];
  const session: CandidateSession = {
    eventAt: (seq) => events[seq],
    snapshotEvents: () => events,
    surface: { nodes: events.map((_, n) => n) },
  };
  return { session, candidate: collectCandidate(session)! };
}

describe("bounded native connector evidence", () => {
  it("passes the observed field and a relevant passage into the reviewer packet", () => {
    const { session, candidate } = fixture(jira);
    const evidence = connectorEvidence(session, candidate, rules);
    const packet = renderExpertReviewTask({
      requestText: candidate.requestText,
      candidateText,
      connectorEvidence: evidence!,
    });
    expect(packet).toContain('"fixVersions":["2.0"]');
    expect(packet).toContain(
      '"excerpt":"The reconciliation summary reports 23 pending records."',
    );
    expect(packet).toContain(
      '"url":"https://jira.example.corp/browse/PROJ-123"',
    );
    expect(packet).not.toMatch(
      /fixture-only|synthetic-fixture|person@example\.com/u,
    );
  });

  it("keeps protected, failed, empty, prior-request and truncated material out of the packet", () => {
    const shared = fixture(jira);
    expect(
      connectorEvidence(shared.session, shared.candidate, []),
    ).toBeUndefined();
    for (const { session, candidate } of [
      fixture({}),
      fixture(jira, { old: true }),
      fixture(jira, { refused: true }),
      fixture({ ...jira, securityRestricted: true }),
    ]) {
      expect(connectorEvidence(session, candidate, rules)).toMatch(
        /verification gap/u,
      );
    }
    const truncated = fixture({ ...jira, descriptionTruncated: true });
    const evidence = connectorEvidence(
      truncated.session,
      truncated.candidate,
      rules,
    );
    expect(evidence).toContain('"gap"');
    expect(evidence).not.toContain('"excerpt"');
  });
});
