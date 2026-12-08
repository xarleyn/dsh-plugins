import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import type { SqliteDatabase } from "@yadsh/dsh-plugin-kit/sqlite";
import type { StoredUser } from "./file.js";

/** One account row, as the OIDC session helpers read and update it. */
export interface AccountRow {
  readonly id: string;
  readonly email: string;
  readonly display_name: string;
  readonly role: string;
  readonly disabled: number;
  readonly token_version: number;
  readonly created_at: string;
  readonly last_login_at: string | null;
  readonly password_salt: string;
  readonly password_hash: string;
  readonly profile_json: string | null;
  readonly starters_json: string | null;
  readonly qa_access_json: string | null;
  /** Added by migration 3, so physically last. */
  readonly notifications_json: string | null;
}

/** Domain separation for the refresh-token encryption key. */
const REFRESH_KEY_INFO = "qa-oidc-refresh-v1";

/** AES-256-GCM key derived from the accounts token secret. */
function refreshKey(secret: string): Buffer {
  return Buffer.from(
    hkdfSync(
      "sha256",
      Buffer.from(secret, "utf8"),
      Buffer.alloc(0),
      Buffer.from(REFRESH_KEY_INFO, "utf8"),
      32,
    ),
  );
}

/** Seal one provider refresh token; only the accounts database can open it. */
export function sealRefreshToken(secret: string, token: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", refreshKey(secret), iv);
  const body = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return [
    "v1",
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    body.toString("base64url"),
  ].join(".");
}

/** Open a sealed refresh token, or null for a malformed/foreign row. */
export function openRefreshToken(
  secret: string,
  sealed: string,
): string | null {
  try {
    const [version, iv, tag, body] = sealed.split(".");
    if (
      version !== "v1" ||
      iv === undefined ||
      tag === undefined ||
      body === undefined
    )
      return null;
    const decipher = createDecipheriv(
      "aes-256-gcm",
      refreshKey(secret),
      Buffer.from(iv, "base64url"),
    );
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([
      decipher.update(Buffer.from(body, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    return null;
  }
}

export interface OidcSessionFacts {
  readonly expiresAt: number;
  readonly chainStartedAt: number;
}

export function oidcSession(
  storage: SqliteDatabase,
  id: string,
  userId: string,
): OidcSessionFacts | undefined {
  const row = storage.db
    .prepare(
      "SELECT expires_at, chain_started_at FROM qa_oidc_sessions WHERE id = ? AND user_id = ? AND expires_at > ?",
    )
    .get(id, userId, Date.now()) as
    { expires_at: number; chain_started_at: number } | undefined;
  return row === undefined
    ? undefined
    : { expiresAt: row.expires_at, chainStartedAt: row.chain_started_at };
}

/** The user behind one session; used when a silent re-auth replaces it. */
export function oidcSessionUser(
  storage: SqliteDatabase,
  id: string,
): string | undefined {
  const row = storage.db
    .prepare("SELECT user_id FROM qa_oidc_sessions WHERE id = ?")
    .get(id) as { user_id: string } | undefined;
  return row?.user_id;
}

/** The signed provider identity attached to one QA account. */
export function oidcIdentityForUser(
  storage: SqliteDatabase,
  userId: string,
): { readonly issuer: string; readonly subject: string } | undefined {
  return storage.db
    .prepare("SELECT issuer, subject FROM qa_oidc_identities WHERE user_id = ?")
    .get(userId) as { issuer: string; subject: string } | undefined;
}

/** Store or rotate the provider refresh token for one session. */
export function attachOidcRefresh(
  storage: SqliteDatabase,
  secret: string,
  sessionId: string,
  userId: string,
  refreshToken: string,
  expiresAt: number,
): void {
  storage.db
    .prepare(
      `INSERT INTO qa_oidc_refresh (session_id, user_id, token_enc, expires_at, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(session_id) DO UPDATE SET
         user_id = excluded.user_id,
         token_enc = excluded.token_enc,
         expires_at = excluded.expires_at,
         updated_at = excluded.updated_at`,
    )
    .run(
      sessionId,
      userId,
      sealRefreshToken(secret, refreshToken),
      expiresAt,
      Date.now(),
    );
}

/** Decrypt the live provider refresh token for one session, or undefined. */
export function oidcRefreshToken(
  storage: SqliteDatabase,
  secret: string,
  sessionId: string,
  userId: string,
): { readonly token: string; readonly expiresAt: number } | undefined {
  const now = Date.now();
  const row = storage.db
    .prepare(
      "SELECT token_enc, expires_at FROM qa_oidc_refresh WHERE session_id = ? AND user_id = ? AND expires_at > ?",
    )
    .get(sessionId, userId, now) as
    { token_enc: string; expires_at: number } | undefined;
  if (row === undefined) return undefined;
  const token = openRefreshToken(secret, row.token_enc);
  return token === null ? undefined : { token, expiresAt: row.expires_at };
}

/** Forget one provider refresh token; a later refresh falls back to the gate. */
export function deleteOidcRefresh(
  storage: SqliteDatabase,
  sessionId: string,
  userId: string,
): void {
  storage.db
    .prepare("DELETE FROM qa_oidc_refresh WHERE session_id = ? AND user_id = ?")
    .run(sessionId, userId);
}

export interface OidcAuthenticateInput {
  readonly userId: string;
  readonly email: string;
  readonly displayName: string;
  readonly role: StoredUser["role"];
  readonly sid: string;
  readonly expiresAt: number;
  readonly chainStartedAt: number;
  readonly refreshToken: string | undefined;
  readonly refreshExpiresAt: number | undefined;
}

export interface OidcSessionUpdate {
  readonly row: AccountRow;
  readonly version: number;
  readonly lastLoginAt: string;
}

/** Create the account facts, session row and optional refresh row together. */
export function authenticateOidcSession(
  storage: SqliteDatabase,
  secret: string,
  input: OidcAuthenticateInput,
): OidcSessionUpdate | undefined {
  return storage.transaction(() => {
    const row = storage.db
      .prepare("SELECT * FROM qa_accounts WHERE id = ?")
      .get(input.userId) as AccountRow | undefined;
    if (!row || row.disabled) return undefined;
    const version = row.token_version + (row.role !== input.role ? 1 : 0);
    const lastLoginAt = new Date().toISOString();
    const now = Date.now();
    storage.db
      .prepare(
        "UPDATE qa_accounts SET email = ?, display_name = ?, role = ?, token_version = ?, last_login_at = ? WHERE id = ?",
      )
      .run(
        input.email,
        input.displayName,
        input.role,
        version,
        lastLoginAt,
        input.userId,
      );
    storage.db
      .prepare("DELETE FROM qa_oidc_sessions WHERE expires_at <= ?")
      .run(now);
    storage.db
      .prepare(
        "DELETE FROM qa_oidc_refresh WHERE expires_at <= ? OR session_id NOT IN (SELECT id FROM qa_oidc_sessions)",
      )
      .run(now);
    storage.db
      .prepare(
        "INSERT INTO qa_oidc_sessions (id, user_id, expires_at, chain_started_at) VALUES (?, ?, ?, ?)",
      )
      .run(input.sid, input.userId, input.expiresAt, input.chainStartedAt);
    if (input.refreshToken !== undefined)
      attachOidcRefresh(
        storage,
        secret,
        input.sid,
        input.userId,
        input.refreshToken,
        input.refreshExpiresAt ?? input.expiresAt,
      );
    return { row, version, lastLoginAt };
  });
}

export interface OidcRefreshInput {
  readonly sessionId: string;
  readonly userId: string;
  readonly email: string;
  readonly displayName: string;
  readonly role: StoredUser["role"];
  readonly expiresAt: number;
  readonly chainStartedAt: number;
  readonly refreshToken: string | undefined;
  readonly refreshExpiresAt: number | undefined;
}

/** Extend one live session after a provider refresh. */
export function refreshOidcSession(
  storage: SqliteDatabase,
  secret: string,
  input: OidcRefreshInput,
): OidcSessionUpdate | undefined {
  return storage.transaction(() => {
    const session = storage.db
      .prepare(
        "SELECT user_id FROM qa_oidc_sessions WHERE id = ? AND user_id = ?",
      )
      .get(input.sessionId, input.userId) as { user_id: string } | undefined;
    if (session === undefined) return undefined;
    const row = storage.db
      .prepare("SELECT * FROM qa_accounts WHERE id = ?")
      .get(input.userId) as AccountRow | undefined;
    if (!row || row.disabled) return undefined;
    const version = row.token_version + (row.role !== input.role ? 1 : 0);
    const lastLoginAt = new Date().toISOString();
    const now = Date.now();
    storage.db
      .prepare(
        "UPDATE qa_accounts SET email = ?, display_name = ?, role = ?, token_version = ?, last_login_at = ? WHERE id = ?",
      )
      .run(
        input.email,
        input.displayName,
        input.role,
        version,
        lastLoginAt,
        input.userId,
      );
    storage.db
      .prepare(
        "UPDATE qa_oidc_sessions SET expires_at = ?, chain_started_at = ? WHERE id = ? AND user_id = ?",
      )
      .run(
        input.expiresAt,
        input.chainStartedAt,
        input.sessionId,
        input.userId,
      );
    if (input.refreshToken !== undefined)
      attachOidcRefresh(
        storage,
        secret,
        input.sessionId,
        input.userId,
        input.refreshToken,
        input.refreshExpiresAt ?? input.expiresAt,
      );
    storage.db
      .prepare("DELETE FROM qa_oidc_sessions WHERE expires_at <= ?")
      .run(now);
    storage.db
      .prepare(
        "DELETE FROM qa_oidc_refresh WHERE expires_at <= ? OR session_id NOT IN (SELECT id FROM qa_oidc_sessions)",
      )
      .run(now);
    return { row, version, lastLoginAt };
  });
}

export function oidcSessionActive(
  storage: SqliteDatabase,
  id: string,
  userId: string,
): boolean {
  return (
    storage.db
      .prepare(
        "SELECT 1 FROM qa_oidc_sessions WHERE id = ? AND user_id = ? AND expires_at > ?",
      )
      .get(id, userId, Date.now()) !== undefined
  );
}

export function revokeOidcSession(storage: SqliteDatabase, id: string): void {
  storage.db
    .prepare("DELETE FROM qa_oidc_refresh WHERE session_id = ?")
    .run(id);
  storage.db.prepare("DELETE FROM qa_oidc_sessions WHERE id = ?").run(id);
}
