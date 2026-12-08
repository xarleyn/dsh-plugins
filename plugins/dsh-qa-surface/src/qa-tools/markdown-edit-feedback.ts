import type { Context } from "@deepseek-ai/cordis";
import type { QaSessionOwnership } from "../session-ownership.js";

/** Preserve the native literal edit and its error code while making recovery actionable. */
export function installMarkdownEditFeedback(
  ctx: Context,
  ownership: QaSessionOwnership,
): () => void {
  return ctx.on(
    "tools/post-execute",
    async (exec, result, next) => {
      const decision = await next();
      if (
        decision.kind === "block" ||
        !result.isError ||
        exec.name !== "edit" ||
        !exec.agent ||
        ownership.rootOf(String(exec.agent.session.id)) === undefined
      )
        return decision;
      const code = result.error.info?.code;
      const path = (exec.arguments as { file_path?: unknown } | undefined)
        ?.file_path;
      if (
        (code !== "FS_EDIT_NOT_FOUND" && code !== "FS_AMBIGUOUS_EDIT") ||
        typeof path !== "string" ||
        !/\.(?:md|markdown)$/iu.test(path)
      )
        return decision;
      const help = {
        code,
        read: { file_path: path },
        hint:
          code === "FS_EDIT_NOT_FOUND"
            ? "Read the affected lines again. Copy a literal fragment including spaces, non-breaking spaces, pipes and inline markup. If a repeat misses, select a smaller unique fragment with an unchanged neighbor."
            : "Expand old_string with unchanged surrounding text until it identifies exactly one occurrence. Keep replace_all false for a one-location edit.",
      };
      return {
        kind: "block",
        info: result.error.info!,
        feedback: [
          ...(decision.content ?? result.content),
          { type: "text", text: JSON.stringify(help) },
        ],
        ...(decision.additionalContexts
          ? { additionalContexts: decision.additionalContexts }
          : {}),
      };
    },
    { global: true },
  );
}
