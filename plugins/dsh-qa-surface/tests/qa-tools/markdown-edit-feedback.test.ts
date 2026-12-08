import { describe, expect, it } from "vitest";
import { installMarkdownEditFeedback } from "../../src/qa-tools/markdown-edit-feedback.js";
import { QaSessionOwnership } from "../../src/session-ownership.js";
import { fakeContext, sessionAgent } from "../helpers/context-fakes.js";

describe("Markdown literal edit feedback", () => {
  it.each(["FS_EDIT_NOT_FOUND", "FS_AMBIGUOUS_EDIT"])(
    "keeps %s and offers exact fragment recovery to the same QA chat",
    async (code) => {
      const fake = fakeContext();
      const dispose = installMarkdownEditFeedback(
        fake.context,
        new QaSessionOwnership((id) => id === "owner"),
      );
      const invoke = (file_path: string, id = "owner") =>
        fake.handler("tools/post-execute")(
          { name: "edit", agent: sessionAgent(id), arguments: { file_path } },
          {
            isError: true,
            error: { info: { code } },
            content: [{ type: "text", text: "Native literal edit refusal" }],
          },
          async () => ({ kind: "accept" }),
        );
      try {
        const refusal = (await invoke("Демо отчёт.md")) as {
          feedback: { text: string }[];
        };
        expect(refusal).toMatchObject({ kind: "block", info: { code } });
        expect(JSON.parse(refusal.feedback.at(-1)!.text)).toMatchObject({
          code,
          read: { file_path: "Демо отчёт.md" },
          hint: expect.stringMatching(/unique fragment|exactly one/u),
        });
        expect(await invoke("example.ts")).toEqual({ kind: "accept" });
        expect(await invoke("Демо отчёт.md", "another-chat")).toEqual({
          kind: "accept",
        });
      } finally {
        dispose();
      }
    },
  );
});
