import { describe, expect, it } from "vitest";
import type { ConversationNode } from "@deepseek-ai/dsh-client-ui-conversation/client";
import { PartialArguments } from "@deepseek-ai/dsh-util-values";
import type { QaMessage } from "../../src/types.js";
import { projectTranscript } from "../../src/client/QaTranscriptAdapter.js";
import { legacy, snapshot } from "../helpers/conversation-fakes.js";

const ROOT = "/workspace/work/.qa-users/6f2a1b3c-0000-4000-8000-aabbccddeeff";
const BUNDLE = ".qa/artifacts/documents/doc_01ABC";

/** The settled result of the `document_create` call the turn made. */
const CREATED = [
  "artifact: doc_01ABC",
  `docx: ${BUNDLE}/report.docx (12.3 KiB, sha256 9f2c1d0a4b5e6f70…)`,
  `manifest: ${BUNDLE}/manifest.json`,
].join("\n");

function created(
  answer: string,
  toolResult: string,
  tool: { name?: string; meta?: unknown; isError?: boolean } = {},
): readonly ConversationNode[] {
  const { name = "document_create", meta, isError = false } = tool;
  return [
    {
      kind: "user",
      seq: 1,
      time: 10,
      source: {},
      content: [{ type: "text", text: "Сделай docx на одну страницу" }],
    },
    {
      kind: "assistant",
      seq: 2,
      time: 20,
      turn: 1,
      step: 1,
      blocks: [
        {
          kind: "tool-call",
          callId: "call-1",
          name,
          argsRaw: '{"formats":["docx"]}',
        },
      ],
    },
    {
      kind: "tool-result",
      seq: 3,
      time: 30,
      callId: "call-1",
      name,
      args: PartialArguments.fromText('{"formats":["docx"]}'),
      call: null,
      callTime: null,
      content: [{ type: "text", text: toolResult }],
      meta,
      isError,
      subCalls: [],
    },
    {
      kind: "assistant",
      seq: 4,
      time: 40,
      turn: 1,
      step: 2,
      blocks: [{ kind: "text", text: answer }],
    },
  ] as ConversationNode[];
}

/** The answer row of a one-turn projection, narrowed to its own fields. */
function answerOf(messages: readonly QaMessage[]) {
  const answer = messages.find((message) => message.role === "assistant");
  if (answer === undefined || answer.role !== "assistant") {
    throw new Error("the projection carried no answer row");
  }
  return answer;
}

describe("transcript artifacts", () => {
  it("offers a Markdown file created by the native write tool without a subsequent read", () => {
    const nodes = created("Готово. `summary.md`", "Created file", {
      name: "write",
      meta: {
        path: `${ROOT}/drafts/summary.md`,
        operation: "create",
        diffs: [],
      },
    });
    const rows = projectTranscript(snapshot(legacy({ nodes })), {
      workspaceRoot: ROOT,
      showToolActivity: false,
    });
    expect(answerOf(rows).artifacts).toEqual([
      {
        path: "drafts/summary.md",
        name: "summary.md",
        format: "md",
        bytes: null,
      },
    ]);
  });

  it("does not offer an unsuccessful write as a file", () => {
    const nodes = created("Не удалось записать файл.", "Write refused", {
      name: "write",
      meta: { path: `${ROOT}/drafts/summary.md`, operation: "create" },
      isError: true,
    });
    const rows = projectTranscript(snapshot(legacy({ nodes })), {
      workspaceRoot: ROOT,
    });
    expect(answerOf(rows).artifacts).toBeUndefined();
  });

  it.each([
    [
      "write",
      "<path>notes/summary.md</path>\n<type>file</type>\n<content>\nCreated file\n</content>",
    ],
    [
      "str_replace_editor",
      `New file created successfully at: ${ROOT}/notes/summary.md`,
    ],
  ])(
    "recovers the exact output from a %s receipt without presentation metadata",
    (name, output) => {
      const nodes = created("Готово.", output, { name });
      const rows = projectTranscript(snapshot(legacy({ nodes })), {
        workspaceRoot: ROOT,
      });
      expect(answerOf(rows).artifacts).toMatchObject([
        { path: "notes/summary.md" },
      ]);
    },
  );

  it("shows a durable compound transfer on a short cold page without duplicating the user prompt", () => {
    const file = {
      format: "docx",
      name: "report.docx",
      path: BUNDLE + "/report.docx",
      sha256Prefix: "9f2c1d0a4b5e6f70",
    };
    const nodes = [
      {
        kind: "user",
        seq: 20,
        time: 20,
        source: { qaDeliveryReply: true, qaDocumentDelivery: file },
        content: [],
      },
    ] as ConversationNode[];
    const rows = projectTranscript(snapshot(legacy({ nodes })));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ role: "assistant", artifacts: [file] });
  });
  it("redelivers an exact previous DOCX in a compound request and keeps the new output", () => {
    const original = created("Original report.", CREATED);
    const newOutput = created(
      "Additional summary.",
      CREATED.replaceAll("report.docx", "summary.docx"),
    );
    const nodes = [
      ...original,
      {
        ...original[0],
        seq: 5,
        content: [
          { type: "text", text: "send report.docx and create summary.docx" },
        ],
      },
      {
        ...newOutput[1],
        seq: 6,
        turn: 2,
        blocks: [
          {
            kind: "tool-call",
            callId: "new-summary",
            name: "document_create",
            argsRaw: "{}",
          },
        ],
      },
      { ...newOutput[2], seq: 7, callId: "new-summary" },
      { ...newOutput[3], seq: 8, turn: 2 },
    ] as ConversationNode[];
    const last = projectTranscript(snapshot(legacy({ nodes })))
      .filter((m) => m.role === "assistant")
      .at(-1);
    expect(last?.text).toContain("Additional summary");
    expect(last?.artifacts?.map((f) => f.name)).toEqual([
      "report.docx",
      "summary.docx",
    ]);
  });
  it.each([
    ["Исправь документ и пришли исправленную версию", true],
    ["Пришли report.docx ещё раз", false],
  ])("reconciles a pending resend with steering: %s", (text, revised) => {
    const original = created("Отчёт готов.", CREATED);
    const updated = created(
      "Исправленный отчёт.",
      CREATED.replaceAll("report.docx", "revised.docx"),
    );
    const nodes = [
      ...original,
      {
        ...original[0],
        seq: 5,
        content: [{ type: "text", text: "resend report.docx" }],
      },
      {
        ...original[3],
        seq: 6,
        turn: 2,
        blocks: [{ kind: "text", text: "Отправляю." }],
      },
      {
        kind: "steering",
        messageId: "steer-1",
        seq: 7,
        time: 70,
        source: {},
        content: [{ type: "text", text }],
      },
      ...(revised
        ? [
            {
              ...updated[1],
              seq: 8,
              turn: 2,
              blocks: [
                {
                  kind: "tool-call",
                  callId: "call-revised",
                  name: "document_create",
                  argsRaw: "{}",
                },
              ],
            },
            { ...updated[2], seq: 9, callId: "call-revised" },
          ]
        : []),
      { ...updated[3], seq: 10, turn: 2 },
    ] as ConversationNode[];
    const last = projectTranscript(snapshot(legacy({ nodes })))
      .filter((m) => m.role === "assistant")
      .at(-1);
    expect(last?.artifacts?.map((file) => file.name)).toEqual([
      revised ? "revised.docx" : "report.docx",
    ]);
  });
  it("renders a completed file transfer even without an assistant generation", () => {
    const file = {
      format: "docx",
      name: "report.docx",
      path: BUNDLE + "/report.docx",
      sha256Prefix: "9f2c1d0a4b5e6f70",
    };
    const rows = projectTranscript(
      snapshot(
        legacy({
          nodes: [
            {
              kind: "user",
              seq: 1,
              time: 10,
              source: {
                kind: "user",
                qaDeliveryReply: true,
                qaDocumentDelivery: file,
              },
              content: [{ type: "text", text: "пришли файл ещё раз" }],
            },
          ] as ConversationNode[],
        }),
      ),
    );
    expect(rows.map((row) => row.role)).toEqual(["user", "assistant"]);
    expect(answerOf(rows).artifacts).toEqual([file]);
    expect(answerOf(rows).review).toBeUndefined();
  });
  it.each([
    "пришли файл ещё раз",
    "Дай мне этот документ",
    "Пришлите, пожалуйста, report.docx",
  ])("reuses the original producer receipt on %s", (request) => {
    const original = created("Отчёт готов.", CREATED);
    const messages = projectTranscript(
      snapshot(
        legacy({
          nodes: [
            ...original,
            {
              kind: "user",
              seq: 5,
              time: 50,
              source: {},
              content: [{ type: "text", text: request }],
            },
            {
              kind: "assistant",
              seq: 6,
              time: 60,
              turn: 2,
              step: 1,
              blocks: [{ kind: "text", text: "Вот файл." }],
            },
          ] as ConversationNode[],
        }),
      ),
    );
    const replies = messages.filter((m) => m.role === "assistant");
    expect(replies[1]?.artifacts).toEqual([
      { ...replies[0]?.artifacts?.[0], sha256Prefix: "9f2c1d0a4b5e6f70" },
    ]);
  });

  it.each([
    ["не присылай файл ещё раз", CREATED],
    ["исправь и пришли файл ещё раз", CREATED],
    ["пришли other.docx", CREATED],
    [
      "пришли файл ещё раз",
      CREATED + "\n" + CREATED.replaceAll("report.docx", "other.docx"),
    ],
  ])("does not guess a document for %s", (request, result) => {
    const nodes = [
      ...created("Готово", result),
      {
        kind: "user",
        seq: 5,
        time: 50,
        source: {},
        content: [{ type: "text", text: request }],
      },
      {
        kind: "assistant",
        seq: 6,
        time: 60,
        turn: 2,
        step: 1,
        blocks: [{ kind: "text", text: "Ответ про report.docx." }],
      },
    ] as ConversationNode[];
    expect(
      projectTranscript(snapshot(legacy({ nodes })))
        .filter((m) => m.role === "assistant")
        .at(-1)?.artifacts,
    ).toBeUndefined();
  });
  it("keeps edit history reachable and never combines unrelated or explicitly named outputs", () => {
    const nodes = [...created("Done", CREATED)];
    const edits = [
      ["input/a.xlsx", "ed1", "a-edited.xlsx"],
      ["input/a.xlsx", "ed2", "a-edited.xlsx"],
      ["ed2/a-edited.xlsx", "ed3", "a-edited.xlsx"],
      ["else/a.xlsx", "other", "a-edited.xlsx"],
      ["input/a.xlsx", "variant", "Alternative.xlsx"],
    ];
    const calls = edits.flatMap(([file, dir, filename], idx) => {
      const callId = "edit-" + idx;
      const argsRaw = JSON.stringify({
        file,
        ...(dir === "variant" ? { filename } : {}),
      });
      return [
        {
          ...nodes[1],
          seq: 2 + idx * 2,
          blocks: [
            { kind: "tool-call", name: "spreadsheet_edit", callId, argsRaw },
          ],
        },
        {
          ...nodes[2],
          seq: 3 + idx * 2,
          name: "spreadsheet_edit",
          callId,
          args: PartialArguments.fromText(argsRaw),
          content: [
            {
              type: "text",
              text: `xlsx: ${dir}/${filename} (1 KiB, sha256 abc…)`,
            },
          ],
        },
      ] as ConversationNode[];
    });
    const messages = projectTranscript(
      snapshot(
        legacy({ nodes: [nodes[0]!, ...calls, { ...nodes[3]!, seq: 20 }] }),
      ),
    );
    const files = answerOf(messages).artifacts!;
    expect(files.map((f) => f.path)).toEqual([
      "ed3/a-edited.xlsx",
      "other/a-edited.xlsx",
      "variant/Alternative.xlsx",
    ]);
    expect(files[0]!.earlierEdits?.map((f) => f.path)).toEqual([
      "ed2/a-edited.xlsx",
      "ed1/a-edited.xlsx",
    ]);
  });
  it("cards the document the turn produced under the answer", () => {
    const messages = projectTranscript(
      snapshot(
        legacy({
          nodes: created("Отчёт готов.", CREATED),
          turnEnds: new Map([[1, 50]]),
        }),
      ),
    );
    expect(answerOf(messages).artifacts).toEqual([
      {
        path: `${BUNDLE}/report.docx`,
        name: "report.docx",
        format: "docx",
        bytes: 12_595,
      },
    ]);
  });

  it("cards the produced file with the work view switched off", () => {
    // `showToolActivity` decides what tool noise a reader is spared; a document
    // the answer handed over is not noise, and hiding the rows must not hide
    // the file the reader asked for.
    const messages = projectTranscript(
      snapshot(legacy({ nodes: created("Готово.", CREATED) })),
    );
    expect(messages.some((message) => message.role === "work")).toBe(false);
    expect(answerOf(messages).artifacts).toHaveLength(1);
  });

  it("masks the workspace directory out of the answer text", () => {
    const messages = projectTranscript(
      snapshot(
        legacy({
          nodes: created(
            `Расположение:\n${ROOT}/${BUNDLE}/report.docx`,
            CREATED,
          ),
          turnEnds: new Map([[1, 50]]),
        }),
      ),
      { workspaceRoot: ROOT },
    );
    const rendered = JSON.stringify(messages);
    expect(rendered).not.toContain("/workspace/");
    expect(rendered).not.toContain(".qa-users");
    expect(rendered).not.toContain("6f2a1b3c");
    expect(answerOf(messages).text).toBe(
      `Расположение:\n${BUNDLE}/report.docx`,
    );
  });

  it("keeps one card per file when a turn rewrote the same bundle", () => {
    const messages = projectTranscript(
      snapshot(
        legacy({
          nodes: [
            ...created("Сначала текстом.", CREATED),
            {
              kind: "assistant",
              seq: 5,
              time: 50,
              turn: 1,
              step: 3,
              blocks: [
                {
                  kind: "tool-call",
                  callId: "call-2",
                  name: "document_convert",
                  argsRaw: "{}",
                },
              ],
            },
            {
              kind: "tool-result",
              seq: 6,
              time: 60,
              callId: "call-2",
              name: "document_convert",
              args: PartialArguments.fromText("{}"),
              call: null,
              callTime: null,
              content: [{ type: "text", text: CREATED }],
              isError: false,
              subCalls: [],
            },
          ],
          turnEnds: new Map([[1, 70]]),
        }),
      ),
    );
    expect(answerOf(messages).artifacts).toHaveLength(1);
  });
});
