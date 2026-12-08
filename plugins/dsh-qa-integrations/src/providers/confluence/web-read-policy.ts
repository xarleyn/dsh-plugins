import type { ResolvedQaIntegrationsConfig } from "../../config.js";
import { posix } from "node:path";

/** Protected sites require the connector's account and space checks. */
export function protectedConfluenceBases(
  config: ResolvedQaIntegrationsConfig,
): URL[] {
  if (!config.enabled || !config.confluence.enabled) return [];
  const credentials = config.managedServiceCredentials;
  return config.confluence.instances
    .filter(
      (site) =>
        config.confluence.allowedSpaces.length > 0 ||
        (credentials.enabled &&
          credentials.profiles.some(
            (profile) =>
              profile.enabled &&
              profile.provider === "confluence" &&
              profile.instance === site.id,
          )),
    )
    .map((site) => new URL(site.baseUrl));
}

function normalizedPath(url: URL): string | undefined {
  try {
    return posix.normalize(
      decodeURIComponent(url.pathname)
        .toLowerCase()
        .replace(/\\/gu, "/")
        .replace(/;[^/]*/gu, "")
        .replace(/\/{2,}/gu, "/"),
    );
  } catch {
    return undefined;
  }
}

export function requiresConfluenceConnector(
  url: URL,
  bases: readonly URL[],
): boolean {
  const requested = normalizedPath(url);
  return bases.some((base) => {
    if (url.host.toLowerCase() !== base.host.toLowerCase()) return false;
    const root = normalizedPath(base)?.replace(/\/$/u, "");
    return (
      requested === undefined ||
      !root ||
      requested === root ||
      requested.startsWith(`${root}/`)
    );
  });
}
