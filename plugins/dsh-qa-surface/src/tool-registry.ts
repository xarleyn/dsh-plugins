import type { Context } from "@deepseek-ai/cordis";
import type { ScopeKey } from "@deepseek-ai/dsh-scope";
import { ToolRegistryUnavailableError } from "@deepseek-ai/dsh-tools";

// A deployment can mount the native root inside each preset, leaving the
// global registry and some ancestors without a callable view.
export function visibleToolDefinitions(
  tools: Context["tools"],
  scope?: ScopeKey,
) {
  try {
    return tools.getAll(scope);
  } catch (error) {
    if (!(error instanceof ToolRegistryUnavailableError)) throw error;
    return [];
  }
}

export function visibleToolDefinition(
  tools: Context["tools"],
  name: string,
  scope?: ScopeKey,
) {
  try {
    return tools.get(name, scope);
  } catch (error) {
    if (!(error instanceof ToolRegistryUnavailableError)) throw error;
    return undefined;
  }
}
