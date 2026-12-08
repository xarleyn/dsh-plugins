import { describe, expect, it } from "vitest";
import { resolveConfig } from "../../src/resolve-config.js";
import { schemaParse } from "../config/config.helpers.js";

const oidc = {
  enabled: true,
  issuer: "https://id.example.corp/realms/demo",
  clientId: "qa-surface",
  redirectUri: "https://qa.example.corp/qa/oidc/callback",
};

describe("QA OIDC configuration", () => {
  it("stays opt-in, preserving local authentication defaults", () => {
    expect(resolveConfig().accounts).toMatchObject({
      localLogin: true,
      oidc: { enabled: false },
    });
  });
  it("retains settings through the Host schema without carrying a client secret", () => {
    const parsed = schemaParse({
      accounts: { enabled: true, localLogin: false, oidc },
    });
    expect(parsed.accounts).toMatchObject({ localLogin: false, oidc });
  });
  it("keeps renewal opt-in and validates its flags and timings", () => {
    const off = resolveConfig({ accounts: { enabled: true, oidc } });
    expect(off.accounts.oidc.renewal).toMatchObject({
      enabled: false,
      refresh: true,
      silent: true,
      leewaySeconds: 120,
      maxSessionSeconds: 43_200,
      silentMaxAttempts: 3,
      silentRetrySeconds: 60,
      rotateRefreshToken: true,
    });
    const on = resolveConfig({
      accounts: {
        enabled: true,
        oidc: {
          ...oidc,
          renewal: {
            enabled: true,
            refresh: false,
            silent: true,
            leewaySeconds: 60,
            maxSessionSeconds: 7_200,
            silentMaxAttempts: 5,
            silentRetrySeconds: 30,
            rotateRefreshToken: false,
          },
        },
      },
    });
    expect(on.accounts.oidc.renewal).toMatchObject({
      enabled: true,
      refresh: false,
      silent: true,
      leewaySeconds: 60,
      maxSessionSeconds: 7_200,
      silentMaxAttempts: 5,
      silentRetrySeconds: 30,
      rotateRefreshToken: false,
    });
  });
  it.each([
    { enabled: false, oidc },
    { enabled: true, localLogin: false },
    { enabled: true, oidc: { ...oidc, issuer: "http://id.example.corp" } },
    {
      enabled: true,
      oidc: {
        ...oidc,
        issuer: "https://" + "user:password" + "@id.example.corp",
      },
    },
    {
      enabled: true,
      oidc: { ...oidc, redirectUri: oidc.redirectUri + "?next=elsewhere" },
    },
    { enabled: true, oidc: { ...oidc, sessionTtlSeconds: 86400 } },
    { enabled: true, oidc: { ...oidc, clientSecretEnv: "invalid-name" } },
    {
      enabled: true,
      oidc: { ...oidc, adminRole: "same", reviewerRole: "same" },
    },
    {
      enabled: true,
      oidc: {
        ...oidc,
        renewal: { enabled: true, refresh: false, silent: false },
      },
    },
    {
      enabled: true,
      oidc: { ...oidc, renewal: { enabled: true, leewaySeconds: 1 } },
    },
    {
      enabled: true,
      oidc: {
        ...oidc,
        renewal: { enabled: true, maxSessionSeconds: 1 },
      },
    },
    {
      enabled: true,
      oidc: {
        ...oidc,
        renewal: { enabled: true, silentMaxAttempts: 99 },
      },
    },
  ])("rejects an unsafe or unusable configuration %#", (accounts) => {
    expect(() => resolveConfig({ accounts })).toThrow();
  });
});
