import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { QaAccounts } from "../../src/accounts/store.js";
import { store } from "../accounts/accounts.helpers.js";

describe("integration token clarification settings", () => {
  it("persists a question preference independently of scopes and enforces the token owner", () => {
    const accounts = store();
    const owner = accounts.register("owner@example.com", "demo-password-1");
    const outsider = accounts.register("other@example.com", "demo-password-1");
    const issued = accounts.mintServiceToken(owner.token, {
      scopes: ["ask"],
      allowClarifications: false,
    });
    expect(issued.allowClarifications).toBe(false);
    expect(accounts.verifyServiceToken(issued.token)).toMatchObject({
      scopes: ["ask"],
      allowClarifications: false,
    });
    expect(
      accounts.setServiceTokenClarifications(outsider.token, issued.id, true),
    ).toBe(false);
    expect(
      accounts.setServiceTokenClarifications(owner.token, issued.id, true),
    ).toBe(true);
    expect(accounts.verifyServiceToken(issued.token)).toMatchObject({
      scopes: ["ask"],
      allowClarifications: true,
    });
    const readOnly = accounts.mintServiceToken(owner.token, {
      scopes: ["sessions:read"],
      allowClarifications: false,
    });
    expect(accounts.verifyServiceToken(readOnly.token)).toMatchObject({
      scopes: ["sessions:read"],
      allowClarifications: false,
    });
    const reloaded = new QaAccounts(accounts.filePath, {
      allowRegistration: true,
      sessionTtlDays: 30,
    });
    expect(
      reloaded
        .listServiceTokens(owner.token)
        .find((token) => token.id === readOnly.id)?.allowClarifications,
    ).toBe(false);
    expect(accounts.revokeServiceToken(owner.token, issued.id)).toBe(true);
    expect(
      accounts.setServiceTokenClarifications(owner.token, issued.id, false),
    ).toBe(false);
  });

  it.each([3, 4, 5, 6])(
    "migrates a v%d database without changing existing token rights or its secret",
    (version) => {
      const accounts = store();
      const owner = accounts.register("owner@example.com", "demo-password-1");
      const issued = accounts.mintServiceToken(owner.token, {
        scopes: ["ask", "sessions:read"],
        allowClarifications: version === 3,
      });
      const db = new DatabaseSync(accounts.filePath);
      db.exec(
        "BEGIN; DROP TABLE qa_deleted_chats; ALTER TABLE qa_ownership DROP COLUMN qa_owner_delete; DROP TABLE qa_pending_session_removals; DROP TABLE qa_account_removals;",
      );
      // The fixture starts at the current schema; put the v9 renewal objects
      // back to the shape the target version actually had.
      db.exec("DROP TABLE IF EXISTS qa_oidc_refresh;");
      if (version >= 5)
        db.exec("ALTER TABLE qa_oidc_sessions DROP COLUMN chain_started_at;");
      if (version < 6)
        db.exec(
          "ALTER TABLE qa_service_tokens DROP COLUMN history_folder_json; DROP TABLE qa_integration_session_folders;",
        );
      if (version < 5)
        db.exec("DROP TABLE qa_oidc_sessions; DROP TABLE qa_oidc_identities;");
      if (version === 3)
        db.exec(
          "ALTER TABLE qa_service_tokens DROP COLUMN allow_clarifications; DROP TABLE qa_integration_request_policies;",
        );
      db.prepare("UPDATE qa_meta SET value=? WHERE key='schema_version'").run(
        String(version),
      );
      db.exec("COMMIT;");
      db.close();
      const migrated = new QaAccounts(accounts.filePath, {
        allowRegistration: true,
        sessionTtlDays: 30,
      });
      expect(migrated.verifyServiceToken(issued.token)).toMatchObject({
        scopes: ["ask", "sessions:read"],
        allowClarifications: version === 3,
      });
      expect(migrated.verifyToken(owner.token)).not.toBeNull();
      const schema = new DatabaseSync(accounts.filePath);
      expect(
        schema
          .prepare("SELECT value FROM qa_meta WHERE key='schema_version'")
          .get(),
      ).toEqual({ value: "9" });
      expect(
        schema
          .prepare(
            "SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'qa_oidc_%' ORDER BY name",
          )
          .all(),
      ).toEqual([
        { name: "qa_oidc_identities" },
        { name: "qa_oidc_refresh" },
        { name: "qa_oidc_sessions" },
      ]);
      schema.close();
      migrated.recordIntegrationRequestPolicy(
        "demo-chat",
        "demo-request",
        false,
      );
      migrated.recordIntegrationRequestPolicy(
        "demo-chat",
        "demo-request",
        true,
      );
      const again = new QaAccounts(accounts.filePath, {
        allowRegistration: true,
        sessionTtlDays: 30,
      });
      expect(
        again.integrationClarificationsAllowed("demo-chat", "demo-request"),
      ).toBe(false);
      expect(
        again.integrationClarificationsAllowed("other-chat", "demo-request"),
      ).toBe(true);
      expect(
        again.integrationRequestPolicy("other-chat", "demo-request"),
      ).toBeUndefined();
      again.recordIntegrationRequestPolicy(
        "demo-chat",
        "allowed-request",
        true,
      );
      expect(
        again.integrationRequestPolicy("demo-chat", "allowed-request"),
      ).toBe(true);
    },
  );
});
