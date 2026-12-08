import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QaAccounts } from "../../src/accounts/store.js";
import { run } from "../../src/cli.js";

const cleanup: (() => void)[] = [];
afterEach(() => {
  cleanup
    .splice(0)
    .reverse()
    .forEach((close) => close());
  vi.useRealTimers();
});
function fixture() {
  const directory = mkdtempSync(path.join(tmpdir(), "qa-oidc-store-"));
  cleanup.push(() => rmSync(directory, { recursive: true, force: true }));
  const open = (options = {}) => {
    const store = new QaAccounts(path.join(directory, "accounts.db"), {
      allowRegistration: true,
      sessionTtlDays: 30,
      ...options,
    });
    cleanup.push(() => store.close());
    return store;
  };
  return { store: open(), open };
}
const identity = () => ({
  issuer: "https://id.example.corp/realms/demo",
  subject: "subject-1",
  email: "reader@example.com",
  displayName: "Demo Reader",
  role: "user" as const,
  expiresAt: Date.now() + 300_000,
  autoProvision: true,
});

describe("OIDC account storage and access boundaries", () => {
  it("persists issuer+subject across stores, preserving identity when email changes", () => {
    const f = fixture();
    const first = f.store.loginOidc(identity());
    const second = f
      .open()
      .loginOidc({ ...identity(), email: "renamed@example.com" });
    expect(second.user.id).toBe(first.user.id);
    expect(second.user.authMethod).toBe("oidc");
    expect(f.open().whoami(second.token)).toMatchObject({
      authenticated: true,
      user: { authMethod: "oidc" },
    });
    expect(f.store.listUsers()).toHaveLength(1);
    expect(second.user.role).toBe("user");
  });

  it("attaches a verified corporate email to an existing account when provisioning is on", () => {
    const f = fixture();
    const local = f.store.register("reader@example.com", "synthetic-password");
    f.store.claimSessions(local.token, ["owned-chat"]);
    const corporate = f.store.loginOidc(identity());
    expect(corporate.user.id).toBe(local.user.id);
    expect(corporate.user.authMethod).toBe("oidc");
    expect(f.store.ownedSessionIds(corporate.token)).toContain("owned-chat");
    expect(f.store.verifyToken(local.token)).toBeNull();
    expect(() =>
      f.store.login(local.user.email, "synthetic-password"),
    ).toThrow();
    expect(() =>
      f.store.setPassword(local.user.email, "new-synthetic-password"),
    ).toThrow();
    f.store.requestPasswordReset(local.user.email);
    expect(f.store.passwordResetRequests()).toHaveLength(0);
  });

  it("encrypts the provider refresh token and extends the same session", () => {
    const f = fixture();
    const first = f.store.loginOidc({
      ...identity(),
      refreshToken: "synthetic-refresh-token",
      refreshExpiresAt: Date.now() + 600_000,
      chainStartedAt: Date.now() - 1_000,
    });
    const context = f.store.oidcRefreshContext(first.token);
    expect(context).not.toBeNull();
    expect(context?.refreshToken).toBe("synthetic-refresh-token");
    expect(context?.subject).toBe(identity().subject);
    expect(f.store.oidcSilentContext(first.token)).toMatchObject({
      sessionId: context?.sessionId,
    });
    expect(
      readFileSync(f.store.filePath).includes("synthetic-refresh-token"),
    ).toBe(false);
    const next = f.store.commitOidcRefresh(
      context!,
      {
        email: identity().email,
        displayName: "Renamed Reader",
        role: "reviewer",
        expiresAt: Date.now() + 300_000,
      },
      "synthetic-refresh-token-2",
      Date.now() + 600_000,
    );
    expect(next.user.id).toBe(first.user.id);
    expect(next.user.role).toBe("reviewer");
    expect(f.store.verifyToken(next.token)).toBe(first.user.id);
    expect(f.store.verifyToken(first.token)).toBeNull();
    expect(f.store.oidcRefreshContext(next.token)?.refreshToken).toBe(
      "synthetic-refresh-token-2",
    );
    f.store.logoutOidc(next.token);
    expect(f.store.oidcRefreshContext(next.token)).toBeNull();
  });

  it("requires operator linking for an existing email when provisioning is off", () => {
    const f = fixture();
    f.store.register("reader@example.com", "synthetic-password");
    expect(() =>
      f.store.loginOidc({ ...identity(), autoProvision: false }),
    ).toThrow();
  });

  it("refuses a second corporate identity for an already linked account", () => {
    const f = fixture();
    f.store.register("reader@example.com", "synthetic-password");
    f.store.loginOidc(identity());
    expect(() =>
      f.store.loginOidc({ ...identity(), subject: "subject-2" }),
    ).toThrow();
  });

  it("separates subjects and issuers even when they use the same email", () => {
    const f = fixture();
    f.store.loginOidc(identity());
    expect(() =>
      f.store.loginOidc({ ...identity(), subject: "other-subject" }),
    ).toThrow();
    expect(() =>
      f.store.loginOidc({
        ...identity(),
        issuer: "https://other.example.corp",
      }),
    ).toThrow();
  });

  it("links through the operator CLI and keeps its persistent account ID", () => {
    const f = fixture();
    const local = f.store.register("reader@example.com", "synthetic-password");
    const io = { out: vi.fn(), err: vi.fn() };
    expect(
      run(
        [
          "--file",
          f.store.filePath,
          "link-oidc",
          local.user.email,
          identity().issuer,
          identity().subject,
        ],
        io,
      ),
    ).toBe(0);
    expect(f.store.verifyToken(local.token)).toBeNull();
    expect(f.store.loginOidc(identity()).user.id).toBe(local.user.id);
  });

  it("revokes only the logged-out QA session across database connections", () => {
    const f = fixture();
    const first = f.store.loginOidc(identity());
    const second = f.store.loginOidc(identity());
    f.open().logoutOidc(first.token);
    expect(f.store.whoami(first.token).authenticated).toBe(false);
    expect(() => f.store.requireUser(first.token)).toThrow();
    expect(f.store.verifyToken(second.token)).toBe(second.user.id);
  });

  it("expires sessions and immediately applies operator disable/revoke", () => {
    const f = fixture();
    vi.useFakeTimers();
    const session = f.store.loginOidc(identity());
    vi.setSystemTime(Date.now() + 300_001);
    expect(f.store.verifyToken(session.token)).toBeNull();
    const next = f.store.loginOidc(identity());
    f.open().revokeTokens(next.user.email);
    expect(f.store.verifyToken(next.token)).toBeNull();
    const active = f.store.loginOidc(identity());
    f.open().setUserDisabled(active.user.email, true);
    expect(f.store.whoami(active.token).authenticated).toBe(false);
    expect(() => f.store.loginOidc(identity())).toThrow();
  });

  it("revokes existing tokens when signed provider roles change", () => {
    const f = fixture();
    const admin = f.store.loginOidc({ ...identity(), role: "admin" });
    const user = f.store.loginOidc(identity());
    expect(f.store.verifyToken(admin.token)).toBeNull();
    expect(user.user.role).toBe("user");
  });

  it("drops OIDC bindings and sessions when an account is removed through another connection", () => {
    const f = fixture();
    f.store.addUser("operator@example.org", "operator-password", {
      role: "admin",
    });
    const reader = f.store.loginOidc(identity());
    f.open().deleteAccount(reader.user.id);
    expect(f.store.verifyToken(reader.token)).toBeNull();
    expect(() =>
      f.store.loginOidc({ ...identity(), autoProvision: false }),
    ).toThrow();
    expect(f.store.loginOidc(identity()).user.id).not.toBe(reader.user.id);
  });

  it("requires linking when provisioning is disabled", () => {
    const f = fixture();
    expect(() =>
      f.store.loginOidc({ ...identity(), autoProvision: false }),
    ).toThrow();
    expect(f.store.listUsers()).toHaveLength(0);
  });

  it("enforces disabled authentication methods server-side, including existing tokens", () => {
    const f = fixture();
    const local = f.store.register("local@example.com", "synthetic-password");
    const corporate = f.store.loginOidc(identity());
    const onlyOidc = f.open({ localLogin: false, oidcEnabled: true });
    expect(() =>
      onlyOidc.login("local@example.com", "synthetic-password"),
    ).toThrow();
    expect(() =>
      onlyOidc.register("new@example.com", "synthetic-password"),
    ).toThrow();
    expect(onlyOidc.verifyToken(local.token)).toBeNull();
    expect(onlyOidc.verifyToken(corporate.token)).toBe(corporate.user.id);
    expect(
      f.open({ oidcEnabled: false }).verifyToken(corporate.token),
    ).toBeNull();
  });
});
