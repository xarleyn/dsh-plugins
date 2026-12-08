import type { QaSurfaceConfig, ResolvedQaOidcConfig } from "../types.js";
import { DEFAULT_QA_SURFACE_CONFIG } from "./defaults.js";
import { assertIntInRange } from "./shared.js";

export function resolveOidc(input: QaSurfaceConfig): ResolvedQaOidcConfig {
  const raw = input.accounts?.oidc;
  const defaults = DEFAULT_QA_SURFACE_CONFIG.accounts.oidc;
  const value = { ...defaults, ...raw };
  for (const key of [
    "issuer",
    "clientId",
    "clientSecretEnv",
    "redirectUri",
    "buttonLabel",
    "requiredRole",
    "adminRole",
    "reviewerRole",
  ] as const) {
    if (typeof value[key] !== "string")
      throw new TypeError(`accounts.oidc.${key} must be a string`);
    value[key] = value[key].trim();
  }
  assertIntInRange(
    "accounts.oidc.sessionTtlSeconds",
    value.sessionTtlSeconds,
    60,
    3600,
  );
  const rawRenewal = raw?.renewal ?? {};
  const renewal = { ...defaults.renewal, ...rawRenewal };
  for (const key of [
    "enabled",
    "refresh",
    "silent",
    "rotateRefreshToken",
  ] as const) {
    if (typeof renewal[key] !== "boolean")
      throw new TypeError(`accounts.oidc.renewal.${key} must be a boolean`);
  }
  assertIntInRange(
    "accounts.oidc.renewal.leewaySeconds",
    renewal.leewaySeconds,
    30,
    3600,
  );
  assertIntInRange(
    "accounts.oidc.renewal.maxSessionSeconds",
    renewal.maxSessionSeconds,
    60,
    604_800,
  );
  assertIntInRange(
    "accounts.oidc.renewal.silentMaxAttempts",
    renewal.silentMaxAttempts,
    1,
    10,
  );
  assertIntInRange(
    "accounts.oidc.renewal.silentRetrySeconds",
    renewal.silentRetrySeconds,
    10,
    3600,
  );
  if (renewal.enabled && !renewal.refresh && !renewal.silent) {
    throw new TypeError(
      "accounts.oidc.renewal requires refresh or silent when enabled",
    );
  }
  const resolvedRenewal = Object.freeze({
    enabled: renewal.enabled ?? defaults.renewal.enabled,
    refresh: renewal.refresh ?? defaults.renewal.refresh,
    silent: renewal.silent ?? defaults.renewal.silent,
    leewaySeconds: renewal.leewaySeconds ?? defaults.renewal.leewaySeconds,
    maxSessionSeconds:
      renewal.maxSessionSeconds ?? defaults.renewal.maxSessionSeconds,
    silentMaxAttempts:
      renewal.silentMaxAttempts ?? defaults.renewal.silentMaxAttempts,
    silentRetrySeconds:
      renewal.silentRetrySeconds ?? defaults.renewal.silentRetrySeconds,
    rotateRefreshToken:
      renewal.rotateRefreshToken ?? defaults.renewal.rotateRefreshToken,
  });
  if (value.enabled) {
    if (!input.accounts?.enabled)
      throw new TypeError("accounts.oidc requires accounts.enabled");
    for (const key of ["issuer", "redirectUri"] as const) {
      const url = new URL(value[key]);
      if (
        url.protocol !== "https:" ||
        url.username ||
        url.password ||
        url.search ||
        url.hash
      ) {
        throw new TypeError(`accounts.oidc.${key} must be a plain HTTPS URL`);
      }
      value[key] = url.href;
    }
    if (!value.clientId || !value.buttonLabel)
      throw new TypeError("accounts.oidc requires clientId and buttonLabel");
    if (
      value.clientSecretEnv &&
      !/^[A-Z_][A-Z0-9_]*$/u.test(value.clientSecretEnv)
    ) {
      throw new TypeError(
        "accounts.oidc.clientSecretEnv must name an environment variable",
      );
    }
    if (value.adminRole && value.adminRole === value.reviewerRole) {
      throw new TypeError("accounts.oidc role mappings must be distinct");
    }
  }
  if (
    input.accounts?.enabled &&
    input.accounts.localLogin === false &&
    !value.enabled
  ) {
    throw new TypeError(
      "accounts.localLogin=false requires accounts.oidc.enabled",
    );
  }
  return Object.freeze({ ...value, renewal: resolvedRenewal });
}
