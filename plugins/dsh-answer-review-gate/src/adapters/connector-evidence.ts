import type { CandidateSession, CollectedCandidate } from "../candidate.js";
import { activeHistoryNodes } from "../context.js";

export interface ConnectorEvidenceRule {
  readonly origin: string;
  readonly jiraProjects?: readonly string[];
  readonly confluenceSpaces?: readonly string[];
}

const OPERATIONS = {
  jira_get_issue: "issues.get",
  confluence_get_page: "pages.get",
} as const;
type Tool = keyof typeof OPERATIONS;

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function sourceUrl(value: unknown): URL | undefined {
  if (typeof value !== "string") return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password)
      return undefined;
    return url;
  } catch {
    return undefined;
  }
}

const SECRET =
  /bearer\s+|authorization|password|credential|secret|api[ _-]?key|token|private[ _-]?key|парол|токен|секрет|ключ доступа|[\w+/-]{25,}=?|[\w.+-]+@[\w.-]+\.[a-z]{2,}/iu;

function compactField(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  return text && text.length <= 120 && !SECRET.test(text) ? text : undefined;
}

function matchingExcerpt(
  value: unknown,
  candidate: string,
): string | undefined {
  if (typeof value !== "string") return undefined;
  const terms = new Set(candidate.toLowerCase().match(/[\p{L}\p{N}]{5,}/gu));
  let best: string | undefined;
  let bestScore = 1;
  for (const raw of value.slice(0, 60_000).split(/\r?\n/u)) {
    const line = raw.trim();
    if (
      !line ||
      line.length > 420 ||
      SECRET.test(line) ||
      /https?:\/\//iu.test(line)
    )
      continue;
    const words = new Set(line.toLowerCase().match(/[\p{L}\p{N}]{5,}/gu));
    const score = [...words].filter((word) => terms.has(word)).length;
    if (score > bestScore) {
      best = line;
      bestScore = score;
    }
  }
  return best;
}

function cite(
  tool: Tool,
  data: Record<string, unknown>,
  candidate: string,
  rules: readonly ConnectorEvidenceRule[],
): object | undefined {
  if (tool === "jira_get_issue") {
    const key =
      typeof data.key === "string" && /^[A-Z][A-Z0-9]+-\d+$/u.test(data.key)
        ? data.key
        : undefined;
    const url = sourceUrl(data.url);
    if (
      !key ||
      !url ||
      data.securityRestricted === true ||
      !url.pathname.endsWith(`/browse/${key}`) ||
      !rules.some(
        (rule) =>
          rule.origin === url.origin &&
          rule.jiraProjects?.includes(key.split("-")[0]!),
      ) ||
      !candidate
        .toUpperCase()
        .match(/\b[A-Z][A-Z0-9]+-\d+\b/gu)
        ?.includes(key)
    )
      return undefined;
    const status = compactField(record(data.status)?.name);
    const fixVersions = Array.isArray(data.fixVersions)
      ? data.fixVersions.slice(0, 4).map(compactField).filter(Boolean)
      : undefined;
    const truncated = data.descriptionTruncated === true;
    const excerpt = truncated
      ? undefined
      : matchingExcerpt(data.description, candidate);
    return {
      key,
      url: url.origin + url.pathname,
      status,
      ...(fixVersions?.length ? { fixVersions } : {}),
      excerpt,
      ...(truncated || (!status && !fixVersions?.length && !excerpt)
        ? {
            gap: "Issue evidence is truncated or the requested fields are unavailable.",
          }
        : {}),
    };
  }
  const source = record(data.source);
  const page = record(data.page);
  const url = sourceUrl(source?.url);
  const site = sourceUrl(source?.site);
  const pageId =
    typeof source?.pageId === "string" && /^\d+$/u.test(source.pageId)
      ? source.pageId
      : undefined;
  const space = record(page?.space)?.key;
  if (
    !site ||
    !pageId ||
    typeof space !== "string" ||
    !rules.some(
      (rule) =>
        rule.origin === site.origin &&
        rule.confluenceSpaces?.includes(space.toUpperCase()),
    ) ||
    (!(url && candidate.includes(url.origin + url.pathname)) &&
      !candidate.match(/\b\d+\b/gu)?.includes(pageId))
  )
    return undefined;
  const body = record(data.untrustedContent);
  const excerpt =
    body?.truncated === true
      ? undefined
      : matchingExcerpt(body?.text, candidate);
  const version = record(page?.version)?.number;
  return {
    pageId,
    ...(url?.origin === site.origin ? { url: url.origin + url.pathname } : {}),
    ...(typeof version === "number" ? { version } : {}),
    ...(excerpt === undefined
      ? {
          gap: "No complete relevant passage was available in the returned page body.",
        }
      : { excerpt }),
  };
}

/** Read only direct connector results in the candidate's active request. */
export function connectorEvidence(
  session: CandidateSession,
  candidate: CollectedCandidate,
  rules: readonly ConnectorEvidenceRule[],
): string | undefined {
  if (rules.length === 0 || candidate.requestSeq === null) return undefined;
  const events = session.snapshotEvents();
  const active = activeHistoryNodes(session, events);
  const calls = new Map<string, Tool>();
  const output: string[] = [];
  for (const [index, event] of events.entries()) {
    const seq = event.seq ?? index;
    if (seq <= candidate.requestSeq || seq >= candidate.candidateSeq) continue;
    const data = record(event.data);
    if (
      event.type === "tool/call" &&
      typeof data?.callId === "string" &&
      (data.name === "jira_get_issue" || data.name === "confluence_get_page")
    ) {
      calls.set(data.callId, data.name);
    }
    if (event.type !== "tool/result" || !active.has(seq)) continue;
    const message = record(data?.message);
    const callId = message?.toolCallId;
    const tool = typeof callId === "string" ? calls.get(callId) : undefined;
    if (!tool) continue;
    const meta = record(data?.meta);
    if (
      message?.isError === true ||
      meta?.operation !== OPERATIONS[tool] ||
      meta.provider !== (tool === "jira_get_issue" ? "jira" : "confluence")
    )
      continue;
    const payload = record(meta.data);
    if (!payload) continue;
    const excerpt = cite(tool, payload, candidate.text, rules);
    if (excerpt) output.push(JSON.stringify({ seq, ...excerpt }));
  }
  return output.length === 0
    ? "No shareable connector passage was available for this candidate. This is a verification gap for any claim relying on that passage."
    : output.slice(-3).join("\n");
}
