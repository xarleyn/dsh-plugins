import type { SessionEventLike } from "@deepseek-ai/dsh-api-session-controller/client";
import type {
  ConversationNodeDefinition,
  ConversationSnapshot,
} from "@deepseek-ai/dsh-client-ui-conversation/client";
import type {
  QaAnswerReview,
  QaAnswerReviewDetails,
  QaAnswerReviewIssue,
} from "../types/answer-review.js";
import type { QaComposerActivity, QaMessage } from "../types.js";

export const QA_REVIEW_NODE = "qa-answer-review";

export function latestChatTurn(snapshot: ConversationSnapshot | undefined) {
  const timeline = snapshot?.views.get("chat")?.timeline;
  const id = timeline?.turnOrder.at(-1);
  return id === undefined ? undefined : timeline?.turns.get(id);
}

export function isReviewInProgress(activity?: QaComposerActivity): boolean {
  return activity === "reviewing" || activity === "recovering";
}

export function composerActivity(
  turn: ReturnType<typeof latestChatTurn>,
  messages: readonly QaMessage[],
  running: boolean,
): QaComposerActivity | undefined {
  // The session's running bit and the conversation timeline publish independently.
  // A closed turn must not supply the review for a newly starting one.
  if (running && turn?.status === "closed") return undefined;
  let review: QaAnswerReview["status"] | undefined;
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message?.role === "user") break;
    if (message?.role === "assistant") {
      if (turn && message.turn === turn.turn) review = message.review?.status;
      break;
    }
  }
  if (review === "cancelled") return review;
  if (turn?.end?.data.reason.kind === "aborted") {
    return isReviewInProgress(review) ? "cancelled" : "stopped";
  }
  if (review !== undefined && (running || !isReviewInProgress(review)))
    return review;
  return running ? "writing" : undefined;
}

declare module "@deepseek-ai/dsh-client-ui-chat/client" {
  interface ChatNodeDataMap {
    "qa-answer-review": QaAnswerReview;
  }
}

const statuses = new Set([
  "reviewing",
  "recovering",
  "pass",
  "revise",
  "failure",
  "cancelled",
  "waived",
]);
const sequence = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

function isReviewIssue(issue: unknown): issue is QaAnswerReviewIssue {
  if (issue === null || typeof issue !== "object") return false;
  const { severity, claim, problem, requiredFix } =
    issue as Partial<QaAnswerReviewIssue>;
  return (
    (severity === "critical" || severity === "major" || severity === "minor") &&
    typeof claim === "string" &&
    typeof problem === "string" &&
    typeof requiredFix === "string"
  );
}

function isReviewDetails(details: unknown): details is QaAnswerReviewDetails {
  if (details === null || typeof details !== "object") return false;
  const { summary, issues, omittedIssues } =
    details as Partial<QaAnswerReviewDetails>;
  return (
    typeof summary === "string" &&
    Array.isArray(issues) &&
    issues.every(isReviewIssue) &&
    sequence(omittedIssues)
  );
}

/** Read only the gate's producer metadata; answer prose never supplies a verdict. */
export function readAnswerReview(
  event: SessionEventLike,
): QaAnswerReview | null {
  if (event.type !== "user/message") return null;
  const source = (
    event.data as { source?: { kind?: unknown; receipt?: unknown } } | null
  )?.source;
  if (
    source?.kind !== "answer-review-status" ||
    source.receipt === null ||
    typeof source.receipt !== "object"
  )
    return null;
  return parseAnswerReview(source.receipt);
}

export function parseAnswerReview(receipt: unknown): QaAnswerReview | null {
  if (receipt === null || typeof receipt !== "object") return null;
  const value = receipt as Partial<QaAnswerReview>;
  if (
    value.version !== 1 ||
    !sequence(value.candidateSeq) ||
    !(value.requestSeq === null || sequence(value.requestSeq)) ||
    typeof value.candidateHash !== "string" ||
    !/^[a-f0-9]{64}$/u.test(value.candidateHash) ||
    !sequence(value.round) ||
    typeof value.at !== "number" ||
    !Number.isFinite(value.at) ||
    value.at < 0 ||
    typeof value.status !== "string" ||
    !statuses.has(value.status)
  )
    return null;
  if (
    value.documents !== undefined &&
    (!Array.isArray(value.documents) ||
      !value.documents.length ||
      !value.documents.every(
        (doc) =>
          doc &&
          typeof doc.name === "string" &&
          doc.name.length > 0 &&
          typeof doc.sha256 === "string" &&
          /^[a-f0-9]{64}$/u.test(doc.sha256) &&
          Array.isArray(doc.sourceSha256) &&
          doc.sourceSha256.every(
            (digest: unknown) =>
              typeof digest === "string" && /^[a-f0-9]{64}$/u.test(digest),
          ),
      ))
  )
    return null;
  const review = value as QaAnswerReview;
  if (
    review.details === undefined ||
    ((review.status === "pass" || review.status === "revise") &&
      isReviewDetails(review.details))
  )
    return review;
  const { details: _invalid, ...statusOnly } = review;
  return statusOnly;
}

function requireReview(event: SessionEventLike): QaAnswerReview {
  const value = readAnswerReview(event);
  if (value === null) throw new Error("Invalid answer review receipt");
  return value;
}

/** One current result per human request, with the latest answer's anchor. */
export const answerReviewConversationDefinition: ConversationNodeDefinition<QaAnswerReview> =
  {
    kind: QA_REVIEW_NODE,
    target: "chat",
    match(event) {
      const receipt = readAnswerReview(event);
      return receipt === null
        ? null
        : {
            id: String(receipt.requestSeq ?? receipt.candidateSeq),
            role: "start",
          };
    },
    start: (_context, match) => requireReview(match.event),
    update: ({ state }, match) => {
      const next = requireReview(match.event);
      if (next.candidateSeq !== state.candidateSeq)
        return next.candidateSeq > state.candidateSeq ? next : state;
      if (next.round < state.round) return state;
      if (state.status === "pass" && isReviewInProgress(next.status))
        return state;
      return next;
    },
    buildViewNode(context) {
      const state = context.state;
      if (state === undefined) return null;
      let anchor: (typeof context.matches)[number] | undefined;
      for (let index = context.matches.length - 1; index >= 0; index--) {
        const match = context.matches[index]!;
        const receipt = readAnswerReview(match.event);
        if (
          receipt?.candidateSeq === state.candidateSeq &&
          receipt.round === state.round &&
          receipt.status === state.status
        ) {
          anchor = match;
          break;
        }
      }
      return {
        key: context.key,
        id: context.id,
        kind: QA_REVIEW_NODE,
        target: "chat",
        anchorSeq: anchor?.event.seq ?? 0,
        location: anchor?.location ?? { kind: "unresolved" },
        visibility: "visible",
        data: state,
      };
    },
  };

export function answerReviewsOf(
  snapshot: ConversationSnapshot | undefined,
): ReadonlyMap<number, QaAnswerReview> {
  const receipts = new Map<number, QaAnswerReview>();
  for (const node of snapshot?.views.get("chat")?.nodes?.values() ?? []) {
    if (node.kind === QA_REVIEW_NODE) {
      const receipt = parseAnswerReview(node.data);
      if (receipt !== null) receipts.set(receipt.candidateSeq, receipt);
    }
  }
  return receipts;
}
