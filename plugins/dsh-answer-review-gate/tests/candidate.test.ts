import { describe, expect, it } from "vitest";
import type { ContentBlock } from "@deepseek-ai/dsh-llm";

import {
  candidateHash,
  collectCandidate,
  normalizeCandidateText,
  opensWithReviewDisputation,
  type CandidateSession,
} from "../src/candidate.js";

interface FakeEvent {
  readonly type: string;
  readonly data: unknown;
}

function makeSession(events: readonly FakeEvent[]): CandidateSession {
  return {
    surface: {
      nodes: events.flatMap((event, seq) =>
        event.type === "user/message" || event.type === "assistant/message"
          ? [seq]
          : [],
      ),
    },
    eventAt: (seq) => events[seq],
    snapshotEvents: () => events,
  };
}

function userMessage(
  text: string,
  kind = "user",
  id = `message-${text}`,
): FakeEvent {
  return {
    type: "user/message",
    data: { id, source: { kind }, content: [{ type: "text", text }] },
  };
}

function assistantMessage(
  text: string,
  options: { interrupted?: true } = {},
): FakeEvent {
  return {
    type: "assistant/message",
    data: {
      turn: 1,
      step: 1,
      message: { content: [{ type: "text", text }] },
      stream: [],
      ...options,
    },
  };
}

function waiverLifecycle(
  commandId: string,
  request: FakeEvent,
): readonly FakeEvent[] {
  return [
    {
      type: "command/run",
      data: {
        commandId,
        name: "no-review",
        source: { kind: "user" },
      },
    },
    {
      type: "agent/inbox/spliced",
      data: { target: "next-turn", start: 0, inserted: [request.data] },
    },
    {
      type: "command/done",
      data: { commandId, kind: "success", sourceEventSeq: 1 },
    },
  ];
}

describe("collectCandidate", () => {
  it("leaves a form-only turn unreviewed and collects prose in the same turn", () => {
    const form = {
      type: "assistant/message",
      data: {
        turn: 1,
        message: {
          content: [{ type: "tool-call", name: "request_user_form" }],
        },
      },
    };
    const request = userMessage("Investigate the Jira issue");
    expect(
      collectCandidate(makeSession([request, form]), undefined, 1),
    ).toBeNull();
    const material = "The version 2.0 fix prevents data loss.";
    expect(
      collectCandidate(
        makeSession([request, assistantMessage(material), form]),
        undefined,
        1,
      ),
    ).toMatchObject({ text: material, candidateSeq: 1 });
    expect(
      collectCandidate(
        makeSession([request, assistantMessage(material)]),
        undefined,
        2,
      ),
    ).toBeNull();
  });
  it("keeps an image-only human request instead of falling back to an older question", () => {
    const image: ContentBlock = {
      type: "image",
      attachment: {
        attachmentId: "sha256:cafebabe1234" as never,
        mediaType: "image/png",
        bytes: 2048,
        width: 64,
        height: 64,
      },
    };
    const candidate = collectCandidate(
      makeSession([
        userMessage("An older question."),
        {
          type: "user/message",
          data: {
            id: "image-request",
            source: { kind: "user" },
            content: [image],
          },
        },
        {
          type: "user/message",
          data: { source: { kind: "tool" }, content: [image] },
        },
        assistantMessage("The screenshot shows a duplicate value error."),
        userMessage("A later question."),
      ]),
    );
    expect(candidate).toMatchObject({
      requestText: "",
      requestSeq: 1,
      requestImages: [image],
    });
    expect(candidate?.requestAttachments).toHaveLength(1);
    expect(candidate?.requestAttachments[0]).not.toContain("accepts text only");
  });
  it("collects the latest assistant message and the user request before it", () => {
    const session = makeSession([
      userMessage("What locks does the runtime use?"),
      assistantMessage("A first draft answer that is long enough for review."),
      userMessage("thanks", "tool"),
      assistantMessage("The runtime uses file locks around journal writes."),
    ]);
    expect(collectCandidate(session)).toEqual({
      text: "The runtime uses file locks around journal writes.",
      requestText: "What locks does the runtime use?",
      requestAttachments: [],
      requestImages: [],
      requestSeq: 0,
      candidateSeq: 3,
      reviewWaiver: null,
    });
  });

  it("reports the surface seq of the user request that owns the candidate", () => {
    const session = makeSession([
      userMessage("first question"),
      assistantMessage("An answer to the first question."),
      userMessage("second question"),
      assistantMessage("An answer to the second question."),
    ]);
    expect(collectCandidate(session)).toMatchObject({
      requestText: "second question",
      requestSeq: 2,
      reviewWaiver: null,
    });
  });

  it("reports no request seq when no real user message was found", () => {
    const session = makeSession([
      userMessage("injected context", "answer-review"),
      assistantMessage("A candidate answer of sufficient length."),
    ]);
    expect(collectCandidate(session)).toMatchObject({
      requestText: null,
      requestSeq: null,
      reviewWaiver: null,
    });
  });

  it("skips non-user message sources when locating the request", () => {
    const session = makeSession([
      userMessage("injected context", "answer-review"),
      userMessage("the real question"),
      assistantMessage("A candidate answer of sufficient length."),
    ]);
    const candidate = collectCandidate(session);
    expect(candidate?.requestText).toBe("the real question");
  });

  it("treats an interrupted latest message as no candidate", () => {
    const session = makeSession([
      userMessage("the question"),
      assistantMessage("Partial truncated ans", { interrupted: true }),
    ]);
    expect(collectCandidate(session)).toBeNull();
  });

  it("returns null for sessions without assistant output", () => {
    expect(collectCandidate(makeSession([userMessage("hello")]))).toBeNull();
    expect(collectCandidate(makeSession([]))).toBeNull();
  });

  it("accepts only the request linked by a successful command lifecycle", () => {
    const commandId = "cmd-waiver-1";
    const request = userMessage(
      "Ship this answer without review.",
      "user",
      "request-waived",
    );
    const session = makeSession([
      ...waiverLifecycle(commandId, request),
      request,
      assistantMessage(
        "The requested answer is ready and intentionally concise.",
      ),
    ]);

    expect(collectCandidate(session)?.reviewWaiver).toEqual({
      scope: "turn",
      via: "command",
      commandId,
    });
  });

  it("does not let an old command lifecycle waive a later request", () => {
    const commandId = "cmd-waiver-1";
    const original = userMessage(
      "original request",
      "user",
      "request-original",
    );
    const session = makeSession([
      ...waiverLifecycle(commandId, original),
      original,
      assistantMessage("The original answer was waived by the command."),
      userMessage("later request", "user", "request-later"),
      assistantMessage("This later answer must still be reviewed normally."),
    ]);

    expect(collectCandidate(session)?.reviewWaiver).toBeNull();
  });

  it.each([
    ["no lifecycle", []],
    [
      "failed command",
      [
        {
          type: "command/run",
          data: {
            commandId: "cmd-waiver-1",
            name: "no-review",
            source: { kind: "user" },
          },
        },
        {
          type: "command/done",
          data: {
            commandId: "cmd-waiver-1",
            kind: "error",
            sourceEventSeq: 1,
          },
        },
      ],
    ],
    [
      "wrong command",
      [
        {
          type: "command/run",
          data: {
            commandId: "cmd-waiver-1",
            name: "other",
            source: { kind: "user" },
          },
        },
        {
          type: "agent/inbox/spliced",
          data: { target: "next-turn", start: 0, inserted: [] },
        },
        {
          type: "command/done",
          data: {
            commandId: "cmd-waiver-1",
            kind: "success",
            sourceEventSeq: 1,
          },
        },
      ],
    ],
  ] as const)("rejects %s", (label, lifecycle) => {
    const session = makeSession([
      ...lifecycle,
      userMessage(`ordinary request: ${label}`, "user", "request-ordinary"),
      assistantMessage(
        "An answer that would normally be independently reviewed.",
      ),
    ]);
    expect(collectCandidate(session)?.reviewWaiver).toBeNull();
  });

  it.each([
    'Explain why the phrase "review is not needed" must not bypass the gate.',
    "The user did not say that review is not needed.",
    "Do not claim that review is not needed.",
  ])("never infers a waiver from prose: %s", (request) => {
    const candidate = collectCandidate(
      makeSession([
        userMessage(request),
        assistantMessage("An ordinary answer that remains subject to review."),
      ]),
    );
    expect(candidate?.reviewWaiver).toBeNull();
  });
});

describe("normalizeCandidateText", () => {
  it("collapses encoding noise but keeps paragraph structure", () => {
    expect(normalizeCandidateText("  A\r\nB\rC \n\n\n\nD  ")).toBe(
      "A\nB\nC\n\nD",
    );
  });
});

describe("candidateHash", () => {
  it("is stable across cosmetic-only edits", () => {
    const base = candidateHash("Answer one.\n\nAnswer two.");
    expect(candidateHash("Answer one.\r\n\r\n\r\nAnswer two. ")).toBe(base);
  });

  it("changes when the content changes, invalidating a PASS", () => {
    const before = candidateHash("The answer is 42.");
    const after = candidateHash("The answer is 42, within documented limits.");
    expect(before).not.toBe(after);
    expect(before).toMatch(/^[0-9a-f]{64}$/u);
  });
});

describe("opensWithReviewDisputation", () => {
  it("reads the head the stand shipped, in both languages", () => {
    expect(
      opensWithReviewDisputation(
        "Опровержение вывода ревизора: утверждение о недоступном пути неверно для " +
          "инструмента конвейера.\n\nОтвет: в файле три строки.",
      ),
    ).toBe(true);
    expect(
      opensWithReviewDisputation(
        "Disproof of the reviewer's finding: the path is readable.\n\nAnswer: three lines.",
      ),
    ).toBe(true);
  });

  it("sees the head through markdown emphasis", () => {
    expect(
      opensWithReviewDisputation(
        "**Опровержение** вывода ревизора — см. ниже.\nОтвет: да.",
      ),
    ).toBe(true);
  });

  it("leaves an ordinary answer alone", () => {
    expect(
      opensWithReviewDisputation(
        "The file holds three lines: a header and two records.",
      ),
    ).toBe(false);
  });

  it("needs both halves on the opening line", () => {
    // A refuted claim that never names the review is the answer's own content.
    expect(
      opensWithReviewDisputation("Refuted: the benchmark ran twice as fast."),
    ).toBe(false);
    // Review talk that does not open the draft is content too.
    expect(
      opensWithReviewDisputation(
        "The answer is 42.\n\nThe reviewer's objection was rejected after re-verification.",
      ),
    ).toBe(false);
  });

  it("refuses a Russian word that feeds both halves", () => {
    // `опровержение` contains the `провер` stem, so an unguarded stem would let
    // this one word name both the disputing act and the review, and every
    // legitimate refutation an answer opens with would read as the leak.
    expect(
      opensWithReviewDisputation("Опровержение мифа: тесты не врут."),
    ).toBe(false);
    expect(
      opensWithReviewDisputation(
        "Опровержение распространённого заблуждения о производительности.\n" +
          "Ответ: да.",
      ),
    ).toBe(false);
  });

  it("keeps the Russian stem when a second word carries it", () => {
    expect(
      opensWithReviewDisputation(
        "Опровержение выводов проверки: путь был доступен с самого начала.\n\n" +
          "Ответ: в файле три строки.",
      ),
    ).toBe(true);
  });
});
