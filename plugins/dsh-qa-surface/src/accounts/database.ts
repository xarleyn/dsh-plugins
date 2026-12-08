import { randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { QaAccountsError } from "./errors.js";
import {
  QaAccountChatDeletions,
  chatDeletionMigration,
} from "./chat-deletions.js";
import { dropAttachedUserSharing } from "../chat-sharing/store.js";
import {
  journalAccountRemoval,
  recoverAccountRemovals,
  removalJournalMigration,
  withRemovalStores,
} from "./removal-journal.js";
import type { QaAdminAuditEvent } from "../types.js";
import type { QaHistoryFolderTarget } from "../types/accounts.js";
import { readFileSync, renameSync } from "node:fs";
import {
  SqliteDatabase,
  type SqliteMigration,
} from "@yadsh/dsh-plugin-kit/sqlite";
import type {
  QaEffectiveCapabilityPolicy,
  QaSkillActivationRecord,
  QaUserAccess,
} from "../types.js";
import {
  snapshotDigest,
  type AccountsFile,
  type StoredNotifications,
  type StoredOwnership,
  type StoredProfile,
  type StoredStarters,
  type StoredUser,
} from "./file.js";
import {
  type AccountRow,
  attachOidcRefresh as storeOidcRefresh,
  authenticateOidcSession,
  deleteOidcRefresh as removeOidcRefresh,
  oidcIdentityForUser as readOidcIdentity,
  oidcRefreshToken as readOidcRefresh,
  oidcSession as readOidcSession,
  oidcSessionActive as isOidcSessionActive,
  oidcSessionUser as readOidcSessionUser,
  refreshOidcSession as extendOidcSession,
  revokeOidcSession as deleteOidcSession,
} from "./oidc-sessions.js";

/** The token secret lives beside the schema version in the meta table. */
const SECRET_KEY = "token_secret";

export interface QaAccountRemoval {
  readonly purge?: {
    readonly roots: readonly string[];
    readonly sessions: readonly string[];
  };
  readonly metadata?: {
    readonly sharingPath?: string;
    readonly qualityPath: string;
    readonly audit: (retained: number, db: DatabaseSync) => QaAdminAuditEvent;
  };
  readonly beforeRemoval?: () => void;
  readonly beforeCommit?: () => void;
}

/**
 * One step per released layout. Versions are dense: a database records the
 * highest one it has applied, and a build refuses to open a file from above it.
 */
const MIGRATIONS: readonly SqliteMigration[] = [
  {
    version: 1,
    up: `
      CREATE TABLE qa_accounts (
        id TEXT PRIMARY KEY,
        seq INTEGER NOT NULL,
        email TEXT NOT NULL,
        display_name TEXT NOT NULL,
        role TEXT NOT NULL,
        disabled INTEGER NOT NULL DEFAULT 0,
        token_version INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        last_login_at TEXT,
        password_salt TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        profile_json TEXT,
        starters_json TEXT,
        qa_access_json TEXT
      );
      CREATE UNIQUE INDEX qa_accounts_email ON qa_accounts (email);

      -- Every admitted chat freezes the capabilities it was admitted with, and
      -- on a real deployment those policies are almost always the same list: 25
      -- snapshots on the live stand were two distinct ones, and restating them
      -- per chat was 45% of the file. One row per distinct policy, referenced.
      CREATE TABLE qa_snapshots (
        hash TEXT PRIMARY KEY,
        json TEXT NOT NULL,
        first_seen_at TEXT NOT NULL
      );

      CREATE TABLE qa_ownership (
        session_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        claimed_at TEXT NOT NULL,
        subrole_id TEXT,
        admin_preview INTEGER NOT NULL DEFAULT 0,
        snapshot_hash TEXT REFERENCES qa_snapshots (hash)
      );
      CREATE INDEX qa_ownership_user ON qa_ownership (user_id, claimed_at DESC);

      CREATE TABLE qa_skill_activations (
        session_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        json TEXT NOT NULL,
        PRIMARY KEY (session_id, seq)
      );
    `,
  },
  {
    version: 2,
    up: `
      -- One row per account that asked for a password reset from the sign-in
      -- screen. The row is what makes "забыли пароль?" a path rather than a
      -- dead end: an operator reads it and sets a new password. Keyed by
      -- account id, so a second tap updates the row instead of queueing a
      -- duplicate, and the count keeps the repetition visible.
      CREATE TABLE qa_password_resets (
        user_id TEXT PRIMARY KEY,
        requested_at TEXT NOT NULL,
        last_requested_at TEXT NOT NULL,
        request_count INTEGER NOT NULL DEFAULT 1
      );
      -- Integration tokens: the credentials a non-browser application
      -- presents to the QA HTTP API. The row keeps a digest of the secret and
      -- never the secret itself, so a copied database is not a copied
      -- credential; scopes, expiry and the revocation column are what make one
      -- token revocable without touching the account's browser sessions.
      CREATE TABLE qa_service_tokens (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        label TEXT NOT NULL,
        token_hash TEXT NOT NULL,
        scopes_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        last_used_at TEXT,
        revoked_at TEXT,
        use_count INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX qa_service_tokens_user
        ON qa_service_tokens (user_id, created_at);
    `,
  },
  {
    version: 3,
    up: `
      -- Which channels a finished turn may use for each reader. Its own column
      -- rather than a field bolted onto the profile: the profile is content the
      -- agent prompt renders, this is a switch the prompt must never see, and a
      -- reader who has never opened the form stores nothing at all.
      ALTER TABLE qa_accounts ADD COLUMN notifications_json TEXT;
    `,
  },
  {
    version: 4,
    up: `
      ALTER TABLE qa_service_tokens ADD COLUMN allow_clarifications INTEGER NOT NULL DEFAULT 1 CHECK(allow_clarifications IN (0,1));
      CREATE TABLE qa_integration_request_policies (
        session_id TEXT NOT NULL,
        request_id TEXT NOT NULL,
        allow_clarifications INTEGER NOT NULL CHECK(allow_clarifications IN (0,1)),
        PRIMARY KEY(session_id, request_id)
      );
    `,
  },
  {
    version: 5,
    up: `
      CREATE TABLE qa_oidc_identities (
        issuer TEXT NOT NULL,
        subject TEXT NOT NULL,
        user_id TEXT NOT NULL REFERENCES qa_accounts(id),
        PRIMARY KEY (issuer, subject),
        UNIQUE (user_id)
      );
      CREATE TABLE qa_oidc_sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES qa_accounts(id),
        expires_at INTEGER NOT NULL
      );
    `,
  },
  {
    version: 6,
    up: `
      ALTER TABLE qa_service_tokens ADD COLUMN history_folder_json TEXT;
      CREATE TABLE qa_integration_session_folders (
        session_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        folder_json TEXT NOT NULL
      );
      CREATE INDEX qa_integration_session_folders_user ON qa_integration_session_folders(user_id);
    `,
  },
  removalJournalMigration,
  chatDeletionMigration,
  {
    version: 9,
    up: `
      ALTER TABLE qa_oidc_sessions ADD COLUMN chain_started_at INTEGER NOT NULL DEFAULT 0;
      CREATE TABLE qa_oidc_refresh (
        session_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        token_enc TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX qa_oidc_refresh_user ON qa_oidc_refresh(user_id);
    `,
  },
];

interface PasswordResetRow {
  readonly user_id: string;
  readonly requested_at: string;
  readonly last_requested_at: string;
  readonly request_count: number;
}

interface OwnershipRow {
  readonly session_id: string;
  readonly user_id: string;
  readonly claimed_at: string;
  readonly subrole_id: string | null;
  readonly admin_preview: number;
  readonly snapshot_json: string | null;
}

interface ServiceTokenRow {
  readonly history_folder_json: string | null;
  readonly allow_clarifications: number;
  readonly id: string;
  readonly user_id: string;
  readonly label: string;
  readonly token_hash: string;
  readonly scopes_json: string;
  readonly created_at: string;
  readonly expires_at: string;
  readonly last_used_at: string | null;
  readonly revoked_at: string | null;
  readonly use_count: number;
}

/**
 * One integration token as it is written. The digest is the only form of the
 * credential storage ever holds; the plaintext exists in the mint call and
 * nowhere else.
 */
export interface StoredServiceToken {
  readonly historyFolder?: QaHistoryFolderTarget;
  readonly allowClarifications: boolean;
  readonly id: string;
  readonly userId: string;
  readonly label: string;
  /** SHA-256 of the token's secret, hex encoded. */
  readonly hash: string;
  readonly scopes: readonly string[];
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly lastUsedAt: string | null;
  readonly revokedAt: string | null;
  readonly useCount: number;
}

function toServiceToken(row: ServiceTokenRow): StoredServiceToken {
  return {
    ...(row.history_folder_json === null
      ? {}
      : {
          historyFolder: JSON.parse(
            row.history_folder_json,
          ) as QaHistoryFolderTarget,
        }),
    id: row.id,
    userId: row.user_id,
    label: row.label,
    hash: row.token_hash,
    scopes: JSON.parse(row.scopes_json) as readonly string[],
    allowClarifications: row.allow_clarifications === 1,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    lastUsedAt: row.last_used_at,
    revokedAt: row.revoked_at,
    useCount: row.use_count,
  };
}

/** How many times a read is retried before a stale model is handed back. */
const CONSISTENT_READ_ATTEMPTS = 4;

/** One ownership record as it is written, before it becomes a row. */
export interface OwnershipWrite {
  readonly sessionId: string;
  readonly owner: StoredOwnership;
}

/** SQLite hands back null-prototype records; the row shapes describe them. */
function asRows<T>(value: unknown): T[] {
  return value as T[];
}

function parseJsonColumn<T>(raw: string | null): T | undefined {
  if (raw === null || raw === "") return undefined;
  return JSON.parse(raw) as T;
}

function toUser(row: AccountRow): StoredUser {
  const profile = parseJsonColumn<StoredProfile>(row.profile_json);
  const starters = parseJsonColumn<StoredStarters>(row.starters_json);
  const qaAccess = parseJsonColumn<QaUserAccess>(row.qa_access_json);
  const notifications = parseJsonColumn<StoredNotifications>(
    row.notifications_json,
  );
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    role: row.role as StoredUser["role"],
    passwordHash: { salt: row.password_salt, hash: row.password_hash },
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
    ...(row.disabled === 1 ? { disabled: true } : {}),
    ...(row.token_version === 0 ? {} : { tokenVersion: row.token_version }),
    ...(profile === undefined ? {} : { profile }),
    ...(starters === undefined ? {} : { starters }),
    ...(qaAccess === undefined ? {} : { qaAccess }),
    ...(notifications === undefined ? {} : { notifications }),
  };
}

/**
 * The deployment's accounts, as tables.
 *
 * The stores this replaces were one JSON document read, parsed and rewritten
 * whole on every mutation — so a chat being opened rewrote every account and
 * every chat the deployment had ever seen, and the cost of that write grew with
 * the deployment's age. Here a mutation touches the row it changes: opening a
 * chat inserts one ownership row, and the file's size stops being a per-turn
 * cost.
 *
 * Cross-process freshness survives the change. The `qa-accounts` CLI writes the
 * same database from a second process, so the in-memory model is invalidated by
 * `PRAGMA data_version`, which SQLite bumps exactly when *another* connection
 * commits — the same guarantee the previous mtime-and-size stamp provided, with
 * no file read to notice it.
 */
export class QaAccountsDatabase {
  readonly storage: SqliteDatabase;
  readonly chatDeletions: QaAccountChatDeletions;
  private observedDataVersion: number;

  constructor(readonly filePath: string) {
    this.storage = new SqliteDatabase(filePath, MIGRATIONS);
    this.chatDeletions = new QaAccountChatDeletions(
      this.storage,
      (sessionIds) => this.removeOwnershipRows(sessionIds),
    );
    this.observedDataVersion = this.readDataVersion();
    this.ensureSecret();
  }

  /** The token secret, creating one for a database that has none yet. */
  get secret(): string {
    const existing = this.storage.meta(SECRET_KEY);
    if (existing !== undefined && existing !== "") return existing;
    throw new Error(
      `qa-accounts: ${this.filePath} has no token secret; refusing to mint tokens`,
    );
  }

  /** True while the in-memory model a caller holds is still current. */
  get unchangedSinceLoad(): boolean {
    return this.readDataVersion() === this.observedDataVersion;
  }

  /** Every account, ownership record and skill activation, as one snapshot. */
  loadAll(): AccountsFile {
    for (let attempt = 0; attempt < CONSISTENT_READ_ATTEMPTS; attempt += 1) {
      const versionBefore = this.readDataVersion();
      const file = this.readModel();
      if (this.readDataVersion() === versionBefore) {
        this.observedDataVersion = versionBefore;
        return file;
      }
      // The version moved while the rows were being read, so the model above
      // combines two database states and cannot be labeled current. Read again.
    }
    // Another connection is committing faster than this store can read. Hand
    // back a model whose baseline is deliberately the version it does *not*
    // reflect, so the next access reloads rather than trusting it.
    return this.readModel();
  }

  /**
   * The accounts model, read as the rows stand right now.
   *
   * Read through {@link loadAll}, never on its own: in autocommit every
   * statement is a snapshot of its own, so these SELECTs are only one state
   * when no other connection committed while they ran — which is exactly what
   * the surrounding `PRAGMA data_version` check proves. The baseline used to be
   * taken *after* the reads, which labeled a model of two states, and the token
   * versions in it, as current: a token revoked by the `qa-accounts` CLI into
   * this window kept working until some later write moved the version again.
   */
  private readModel(): AccountsFile {
    const users = asRows<AccountRow>(
      this.storage.db.prepare("SELECT * FROM qa_accounts ORDER BY seq").all(),
    );
    const ownershipRows = asRows<OwnershipRow>(
      this.storage.db
        .prepare(
          `SELECT o.session_id, o.user_id, o.claimed_at, o.subrole_id,
                  o.admin_preview, s.json AS snapshot_json
             FROM qa_ownership o
             LEFT JOIN qa_snapshots s ON s.hash = o.snapshot_hash
            WHERE NOT EXISTS (
              SELECT 1 FROM qa_deleted_chats d WHERE d.session_id = o.session_id
            )`,
        )
        .all(),
    );
    const ownership: Record<string, StoredOwnership> = {};
    for (const row of ownershipRows) {
      const snapshot = parseJsonColumn<QaEffectiveCapabilityPolicy>(
        row.snapshot_json,
      );
      const skillActivations = asRows<{ json: string }>(
        this.storage.db
          .prepare(
            "SELECT json FROM qa_skill_activations WHERE session_id = ? ORDER BY seq",
          )
          .all(row.session_id),
      );
      ownership[row.session_id] = {
        userId: row.user_id,
        claimedAt: row.claimed_at,
        ...(row.subrole_id === null ? {} : { subroleId: row.subrole_id }),
        ...(row.admin_preview === 1 ? { adminPreview: true } : {}),
        ...(snapshot === undefined ? {} : { capabilitySnapshot: snapshot }),
        ...(skillActivations.length === 0
          ? {}
          : {
              skillActivations: skillActivations.map(
                (entry) => JSON.parse(entry.json) as QaSkillActivationRecord,
              ),
            }),
      };
    }
    return {
      version: 1,
      secret: this.secret,
      users: users.map((row) => {
        const user = toUser(row);
        return this.isOidcUser(user.id)
          ? { ...user, authMethod: "oidc" as const }
          : user;
      }),
      ownership,
    };
  }

  /** Append one account, preserving the order accounts are listed in. */
  insertUser(user: StoredUser): void {
    this.storage.transaction(() => {
      this.writeUser(user);
    });
  }

  /** Replace one account's row in place. */
  updateUser(user: StoredUser): void {
    this.storage.transaction(() => {
      this.writeUser(user, { replace: true });
    });
  }

  oidcUserId(issuer: string, subject: string): string | undefined {
    const row = this.storage.db
      .prepare(
        "SELECT user_id FROM qa_oidc_identities WHERE issuer = ? AND subject = ?",
      )
      .get(issuer, subject) as { user_id: string } | undefined;
    return row?.user_id;
  }

  isOidcUser(userId: string): boolean {
    return (
      this.storage.db
        .prepare("SELECT 1 FROM qa_oidc_identities WHERE user_id = ?")
        .get(userId) !== undefined
    );
  }

  /** Account creation and identity attachment must commit together. */
  attachOidcIdentity(
    issuer: string,
    subject: string,
    user: StoredUser,
    create: boolean,
  ): void {
    this.storage.transaction(() => {
      if (create) this.writeUser(user);
      else this.writeUser(user, { replace: true });
      this.storage.db
        .prepare(
          "INSERT INTO qa_oidc_identities (issuer, subject, user_id) VALUES (?, ?, ?)",
        )
        .run(issuer, subject, user.id);
    });
  }

  /** Re-read and update authentication facts under the same write transaction. */
  authenticateOidc(
    userId: string,
    email: string,
    displayName: string,
    role: StoredUser["role"],
    sid: string,
    expiresAt: number,
    chainStartedAt: number,
    refreshToken?: string,
    refreshExpiresAt?: number,
  ): StoredUser | undefined {
    const result = authenticateOidcSession(this.storage, this.secret, {
      userId,
      email,
      displayName,
      role,
      sid,
      expiresAt,
      chainStartedAt,
      refreshToken,
      refreshExpiresAt,
    });
    if (!result) return undefined;
    return {
      ...toUser(result.row),
      email,
      displayName,
      role,
      tokenVersion: result.version,
      lastLoginAt: result.lastLoginAt,
      authMethod: "oidc",
    };
  }

  /** One live OIDC session row, or undefined when it expired/was revoked. */
  oidcSession(
    id: string,
    userId: string,
  ):
    | { readonly expiresAt: number; readonly chainStartedAt: number }
    | undefined {
    return readOidcSession(this.storage, id, userId);
  }

  /** The user behind one session; used when a silent re-auth replaces it. */
  oidcSessionUser(id: string): string | undefined {
    return readOidcSessionUser(this.storage, id);
  }

  /** The signed provider identity attached to one QA account. */
  oidcIdentityForUser(
    userId: string,
  ): { readonly issuer: string; readonly subject: string } | undefined {
    return readOidcIdentity(this.storage, userId);
  }

  /** Store or rotate the provider refresh token for one session. */
  attachOidcRefresh(
    sessionId: string,
    userId: string,
    refreshToken: string,
    expiresAt: number,
  ): void {
    storeOidcRefresh(
      this.storage,
      this.secret,
      sessionId,
      userId,
      refreshToken,
      expiresAt,
    );
  }

  /** Decrypt the live provider refresh token for one session, or undefined. */
  oidcRefreshToken(
    sessionId: string,
    userId: string,
  ): { readonly token: string; readonly expiresAt: number } | undefined {
    return readOidcRefresh(this.storage, this.secret, sessionId, userId);
  }

  /** Forget one provider refresh token; a later refresh falls back to the gate. */
  deleteOidcRefresh(sessionId: string, userId: string): void {
    removeOidcRefresh(this.storage, sessionId, userId);
  }

  /**
   * Extend one live session after a provider refresh. The user row and the
   * session row move in the same transaction; a role change bumps the token
   * version so every token minted under the old role is invalidated.
   */
  refreshOidcSession(input: {
    readonly sessionId: string;
    readonly userId: string;
    readonly email: string;
    readonly displayName: string;
    readonly role: StoredUser["role"];
    readonly expiresAt: number;
    readonly chainStartedAt: number;
    readonly refreshToken?: string;
    readonly refreshExpiresAt?: number;
  }): StoredUser | undefined {
    const result = extendOidcSession(this.storage, this.secret, {
      sessionId: input.sessionId,
      userId: input.userId,
      email: input.email,
      displayName: input.displayName,
      role: input.role,
      expiresAt: input.expiresAt,
      chainStartedAt: input.chainStartedAt,
      refreshToken: input.refreshToken,
      refreshExpiresAt: input.refreshExpiresAt,
    });
    if (!result) return undefined;
    return {
      ...toUser(result.row),
      email: input.email,
      displayName: input.displayName,
      role: input.role,
      tokenVersion: result.version,
      lastLoginAt: result.lastLoginAt,
      authMethod: "oidc",
    };
  }

  oidcSessionActive(id: string, userId: string): boolean {
    return isOidcSessionActive(this.storage, id, userId);
  }

  revokeOidcSession(id: string): void {
    deleteOidcSession(this.storage, id);
  }

  /**
   * Record one forgotten-password request. A repeat from the same account
   * moves the row up the queue and counts up, so the console shows "asked
   * again" rather than an identical-looking pile of rows.
   */
  recordPasswordReset(userId: string, at: string): void {
    this.storage.transaction(() => {
      this.storage.db
        .prepare(
          `INSERT INTO qa_password_resets
             (user_id, requested_at, last_requested_at, request_count)
           VALUES (?, ?, ?, 1)
           ON CONFLICT(user_id) DO UPDATE SET
             last_requested_at = excluded.last_requested_at,
             request_count = qa_password_resets.request_count + 1`,
        )
        .run(userId, at, at);
    });
  }

  /** Every pending request, newest first. */
  listPasswordResets(): readonly PasswordResetRow[] {
    return asRows<PasswordResetRow>(
      this.storage.db
        .prepare(
          `SELECT user_id, requested_at, last_requested_at, request_count
             FROM qa_password_resets
            ORDER BY last_requested_at DESC, user_id`,
        )
        .all(),
    );
  }

  /** Drop an account's pending request: it was answered, or it is moot. */
  clearPasswordReset(userId: string): void {
    this.storage.transaction(() => {
      this.storage.db
        .prepare("DELETE FROM qa_password_resets WHERE user_id = ?")
        .run(userId);
    });
  }

  /** Record a successful sign-in without rewriting the account. */
  touchLogin(userId: string, at: string): void {
    this.storage.transaction(() => {
      this.storage.db
        .prepare("UPDATE qa_accounts SET last_login_at = ? WHERE id = ?")
        .run(at, userId);
    });
  }

  /** Claim one chat for an account. */
  insertOwnership(
    sessionId: string,
    owner: StoredOwnership,
    reserved = false,
  ): void {
    this.storage.transaction(() => {
      this.requireExistingOwner(owner.userId);
      this.writeOwnership(sessionId, owner);
      if (reserved)
        this.storage.db
          .prepare(
            "UPDATE qa_ownership SET qa_owner_delete=1 WHERE session_id=?",
          )
          .run(sessionId);
    });
  }

  /** Claim many chats at once, which is how a browser's index migrates. */
  insertOwnershipMany(rows: readonly OwnershipWrite[]): void {
    if (rows.length === 0) return;
    this.storage.transaction(() => {
      for (const userId of new Set(rows.map((row) => row.owner.userId)))
        this.requireExistingOwner(userId);
      for (const row of rows) this.writeOwnership(row.sessionId, row.owner);
    });
  }

  /** Rewrite an existing chat's pinned role, preview flag or snapshot. */
  updateOwnership(sessionId: string, owner: StoredOwnership): void {
    this.storage.transaction(() => {
      if (
        !this.storage.db
          .prepare(
            "SELECT 1 FROM qa_ownership WHERE session_id=? AND user_id=?",
          )
          .get(sessionId, owner.userId)
      )
        throw new QaAccountsError(
          "account-changed",
          "session ownership changed",
        );
      this.writeOwnership(sessionId, owner);
    });
  }

  private requireExistingOwner(id: string): void {
    if (
      !this.storage.db.prepare("SELECT 1 FROM qa_accounts WHERE id=?").get(id)
    )
      throw new QaAccountsError(
        "account-unknown",
        "session owner no longer exists",
      );
  }

  /** Read the committed identity while excluding a concurrent purge or recovery. */
  reconcileRemoval(work: (exists: (id: string) => boolean) => void): void {
    this.storage.transaction(() => {
      const user = this.storage.db.prepare(
        "SELECT 1 FROM qa_accounts WHERE id=?",
      );
      work((id) => user.get(id) !== undefined);
    });
  }

  /** Hold the SQLite writer from the ownership check through synchronous erasure and commit. */
  deleteAccount(userId: string, options: QaAccountRemoval): number {
    const db = this.storage.db;
    const remove = () =>
      this.storage.transaction(() => {
        this.requireExistingOwner(userId);
        options.beforeRemoval?.();
        const otherAdmin = db
          .prepare(
            "SELECT 1 FROM qa_accounts WHERE role = 'admin' AND disabled = 0 AND id <> ? LIMIT 1",
          )
          .get(userId);
        if (!otherAdmin)
          throw new QaAccountsError(
            "last-admin",
            "cannot delete the last enabled administrator",
          );
        const owned = db
          .prepare("SELECT session_id FROM qa_ownership WHERE user_id=?")
          .all(userId) as { session_id: string }[];
        if (options.purge) {
          const expected = new Set(options.purge.roots);
          if (
            owned.length !== expected.size ||
            owned.some((row) => !expected.has(row.session_id))
          )
            throw new QaAccountsError(
              "account-changed",
              "conversation ownership changed during removal",
            );
          const ownerOf = db.prepare(
            "SELECT user_id FROM qa_ownership WHERE session_id=?",
          );
          for (const id of options.purge.sessions) {
            const row = ownerOf.get(id);
            if (row && row.user_id !== userId)
              throw new QaAccountsError(
                "account-changed",
                "session belongs to another account",
              );
          }
          this.removeOwnershipRows(options.purge.sessions);
        }
        for (const table of [
          "qa_oidc_sessions",
          "qa_oidc_identities",
          "qa_service_tokens",
          "qa_password_resets",
          "qa_integration_session_folders",
        ]) {
          db.prepare(`DELETE FROM ${table} WHERE user_id = ?`).run(userId);
        }
        if (
          !db.prepare("DELETE FROM qa_accounts WHERE id = ?").run(userId)
            .changes
        )
          throw new QaAccountsError("account-unknown", "no such account");
        const retained = options.purge ? 0 : owned.length;
        if (options.metadata) {
          const sessions = options.purge?.sessions ?? [];
          // Check destination writes before moving files. Their speculative changes
          // are rolled back, so only the accounts file contains a committed decision.
          db.exec("SAVEPOINT removal_preflight");
          if (options.metadata.sharingPath)
            dropAttachedUserSharing(db, userId, sessions);
          const audit = options.metadata.audit(retained, db);
          db.exec("ROLLBACK TO removal_preflight; RELEASE removal_preflight");
          journalAccountRemoval(db, userId, options.metadata, audit, sessions);
        }
        options.beforeCommit?.();
        return retained;
      });
    return options.metadata
      ? withRemovalStores(db, options.metadata, remove)
      : remove();
  }

  recoverAccountRemovals(userId?: string): void {
    recoverAccountRemovals(this.storage, userId);
  }

  /** Forget chats: a rolled-back reservation, or a chat the Harness lost. */
  deleteOwnership(sessionIds: readonly string[]): void {
    if (sessionIds.length === 0) return;
    this.storage.transaction(() => this.removeOwnershipRows(sessionIds));
  }

  private removeOwnershipRows(sessionIds: readonly string[]): void {
    const remove = this.storage.db.prepare(
      "DELETE FROM qa_ownership WHERE session_id = ?",
    );
    for (const sessionId of sessionIds) {
      remove.run(sessionId);
      this.storage.db
        .prepare(
          "DELETE FROM qa_integration_request_policies WHERE session_id = ?",
        )
        .run(sessionId);
      this.storage.db
        .prepare(
          "DELETE FROM qa_integration_session_folders WHERE session_id = ?",
        )
        .run(sessionId);
      this.storage.db
        .prepare("DELETE FROM qa_skill_activations WHERE session_id = ?")
        .run(sessionId);
    }
    this.gcSnapshots();
  }

  /** Record one freshly minted integration token (digest only, never a secret). */
  insertServiceToken(token: StoredServiceToken): void {
    this.storage.transaction(() => {
      this.storage.db
        .prepare(
          `INSERT INTO qa_service_tokens
             (id, user_id, label, token_hash, scopes_json, created_at,
              expires_at, last_used_at, revoked_at, use_count, allow_clarifications, history_folder_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          token.id,
          token.userId,
          token.label,
          token.hash,
          JSON.stringify(token.scopes),
          token.createdAt,
          token.expiresAt,
          token.lastUsedAt,
          token.revokedAt,
          token.useCount,
          token.allowClarifications ? 1 : 0,
          token.historyFolder === undefined
            ? null
            : JSON.stringify(token.historyFolder),
        );
    });
  }

  /** Store the authenticated token policy before admitting its request to the inbox. */
  recordIntegrationRequestPolicy(
    sessionId: string,
    requestId: string,
    allowed: boolean,
  ): void {
    this.storage.db
      .prepare(
        "INSERT OR IGNORE INTO qa_integration_request_policies VALUES (?,?,?)",
      )
      .run(sessionId, requestId, allowed ? 1 : 0);
  }

  integrationRequestPolicy(
    sessionId: string,
    requestId: string,
  ): boolean | undefined {
    const row = this.storage.db
      .prepare(
        "SELECT allow_clarifications FROM qa_integration_request_policies WHERE session_id=? AND request_id=?",
      )
      .get(sessionId, requestId) as
      { allow_clarifications: number } | undefined;
    return row === undefined ? undefined : row.allow_clarifications !== 0;
  }

  setServiceTokenClarifications(
    userId: string,
    tokenId: string,
    allowed: boolean,
  ): boolean {
    const result = this.storage.db
      .prepare(
        "UPDATE qa_service_tokens SET allow_clarifications=? WHERE id=? AND user_id=? AND revoked_at IS NULL AND expires_at>?",
      )
      .run(allowed ? 1 : 0, tokenId, userId, new Date().toISOString());
    return result.changes > 0;
  }

  setServiceTokenHistoryFolder(
    userId: string,
    tokenId: string,
    folder: QaHistoryFolderTarget | null,
  ): boolean {
    return (
      this.storage.db
        .prepare(
          "UPDATE qa_service_tokens SET history_folder_json=? WHERE id=? AND user_id=? AND revoked_at IS NULL AND expires_at>?",
        )
        .run(
          folder === null ? null : JSON.stringify(folder),
          tokenId,
          userId,
          new Date().toISOString(),
        ).changes > 0
    );
  }

  recordIntegrationSessionFolder(
    userId: string,
    sessionId: string,
    folder: QaHistoryFolderTarget,
  ): void {
    this.storage.db
      .prepare(
        "INSERT OR IGNORE INTO qa_integration_session_folders SELECT session_id, user_id, ? FROM qa_ownership WHERE session_id=? AND user_id=?",
      )
      .run(JSON.stringify(folder), sessionId, userId);
  }

  integrationSessionFolders(
    userId: string,
  ): Readonly<Record<string, QaHistoryFolderTarget>> {
    const rows = this.storage.db
      .prepare(
        "SELECT f.session_id, f.folder_json FROM qa_integration_session_folders f JOIN qa_ownership o ON o.session_id=f.session_id AND o.user_id=f.user_id WHERE f.user_id=?",
      )
      .all(userId) as { session_id: string; folder_json: string }[];
    return Object.fromEntries(
      rows.map((row) => [
        row.session_id,
        JSON.parse(row.folder_json) as QaHistoryFolderTarget,
      ]),
    );
  }

  /**
   * One integration token by id, revoked and expired ones included.
   *
   * The caller needs the revoked ones: presenting a revoked token must be a
   * refusal, not a lookup miss, and the two are only distinguishable when the
   * row still answers.
   */
  serviceToken(tokenId: string): StoredServiceToken | undefined {
    const row = this.storage.db
      .prepare("SELECT * FROM qa_service_tokens WHERE id = ?")
      .get(tokenId) as ServiceTokenRow | undefined;
    return row === undefined ? undefined : toServiceToken(row);
  }

  /** Every integration token of one account, oldest first. */
  serviceTokensOf(userId: string): readonly StoredServiceToken[] {
    return asRows<ServiceTokenRow>(
      this.storage.db
        .prepare(
          "SELECT * FROM qa_service_tokens WHERE user_id = ? ORDER BY created_at, id",
        )
        .all(userId),
    ).map(toServiceToken);
  }

  /** Record that one token was used, without rewriting its row. */
  touchServiceToken(tokenId: string, at: string): void {
    this.storage.transaction(() => {
      this.storage.db
        .prepare(
          `UPDATE qa_service_tokens
              SET last_used_at = ?, use_count = use_count + 1
            WHERE id = ?`,
        )
        .run(at, tokenId);
    });
  }

  /** Revoke one token; already-revoked tokens keep their first timestamp. */
  revokeServiceToken(tokenId: string, at: string): boolean {
    return this.storage.transaction(() => {
      const result = this.storage.db
        .prepare(
          "UPDATE qa_service_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL",
        )
        .run(at, tokenId);
      return result.changes > 0;
    });
  }

  /** Revoke every token of one account; returns how many were still live. */
  revokeServiceTokensOf(userId: string, at: string): number {
    return this.storage.transaction(() => {
      const result = this.storage.db
        .prepare(
          "UPDATE qa_service_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL",
        )
        .run(at, userId);
      return Number(result.changes);
    });
  }

  /**
   * Append one skill activation and keep the newest `limit` of them. The list
   * is bounded because a long session may activate skills many times, and the
   * oldest entries stop being interesting long before the store does.
   */
  appendSkillActivation(
    sessionId: string,
    entry: QaSkillActivationRecord,
    limit: number,
  ): readonly QaSkillActivationRecord[] {
    return this.storage.transaction(() => {
      const next = this.storage.db
        .prepare(
          "SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM qa_skill_activations WHERE session_id = ?",
        )
        .get(sessionId) as { next: number };
      this.storage.db
        .prepare(
          "INSERT INTO qa_skill_activations (session_id, seq, json) VALUES (?, ?, ?)",
        )
        .run(sessionId, next.next, JSON.stringify(entry));
      if (limit > 0) {
        this.storage.db
          .prepare(
            `DELETE FROM qa_skill_activations
              WHERE session_id = ?
                AND seq <= ? - ?`,
          )
          .run(sessionId, next.next, limit);
      }
      const kept = asRows<{ json: string }>(
        this.storage.db
          .prepare(
            "SELECT json FROM qa_skill_activations WHERE session_id = ? ORDER BY seq",
          )
          .all(sessionId),
      );
      return kept.map((row) => JSON.parse(row.json) as QaSkillActivationRecord);
    });
  }

  /**
   * Import a pre-SQLite `qa-accounts.json` exactly once, then rename it away.
   *
   * The import is verified *inside* the transaction and before the file is
   * retired — every account and every ownership record must have arrived, and
   * the token secret must be the one the file carried — because a silent
   * partial import would either lock accounts out or hand a chat to the wrong
   * owner. A database that already holds accounts is never overwritten by a
   * leftover file.
   */
  importLegacyFile(
    legacyFilePath: string | undefined,
  ): AccountsFile | undefined {
    if (legacyFilePath === undefined) return undefined;
    let raw: string;
    try {
      raw = readFileSync(legacyFilePath, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
    const legacy = this.parseLegacyFile(legacyFilePath, raw);
    if (this.hasAccounts()) return undefined;
    const imported = this.storage.transaction(() => {
      this.storage.setMeta(SECRET_KEY, legacy.secret);
      for (const user of legacy.users) this.writeUser(user);
      for (const [sessionId, owner] of Object.entries(legacy.ownership)) {
        this.writeOwnership(sessionId, owner);
      }
      const arrived = this.loadAll();
      this.assertImportArrived(legacyFilePath, legacy, arrived);
      return arrived;
    });
    renameSync(
      legacyFilePath,
      `${legacyFilePath}.migrated-${new Date().toISOString().replace(/[:.]/gu, "-")}`,
    );
    return imported;
  }

  private assertImportArrived(
    legacyFilePath: string,
    legacy: AccountsFile,
    imported: AccountsFile,
  ): void {
    const problems: string[] = [];
    if (imported.secret !== legacy.secret) {
      problems.push("the token secret did not arrive");
    }
    if (imported.users.length !== legacy.users.length) {
      problems.push(
        `expected ${legacy.users.length} accounts, imported ${imported.users.length}`,
      );
    }
    const expectedSessions = Object.keys(legacy.ownership).length;
    const importedSessions = Object.keys(imported.ownership).length;
    if (importedSessions !== expectedSessions) {
      problems.push(
        `expected ${expectedSessions} chat records, imported ${importedSessions}`,
      );
    }
    if (problems.length > 0) {
      throw new Error(
        `qa-accounts: importing ${legacyFilePath} failed verification (${problems.join("; ")}); the file is left in place and the import was rolled back`,
      );
    }
  }

  close(): void {
    this.storage.close();
  }

  private hasAccounts(): boolean {
    const row = this.storage.db
      .prepare("SELECT COUNT(*) AS count FROM qa_accounts")
      .get() as { count: number };
    return row.count > 0;
  }

  private readDataVersion(): number {
    const row = this.storage.db.prepare("PRAGMA data_version").get() as {
      data_version: number;
    };
    return row.data_version;
  }

  private ensureSecret(): void {
    const existing = this.storage.meta(SECRET_KEY);
    if (existing !== undefined && existing !== "") return;
    this.storage.transaction(() => {
      // 32 random bytes, base64url — the shape the tokens already assume.
      this.storage.setMeta(SECRET_KEY, randomBytes(32).toString("base64url"));
    });
  }

  /** The account columns, in the order both write statements bind them. */
  private accountColumns(
    user: StoredUser,
  ): readonly (string | number | null)[] {
    return [
      user.email,
      user.displayName,
      user.role,
      user.disabled === true ? 1 : 0,
      user.tokenVersion ?? 0,
      user.createdAt,
      user.lastLoginAt,
      user.passwordHash.salt,
      user.passwordHash.hash,
      user.profile === undefined ? null : JSON.stringify(user.profile),
      user.starters === undefined ? null : JSON.stringify(user.starters),
      user.qaAccess === undefined ? null : JSON.stringify(user.qaAccess),
      user.notifications === undefined
        ? null
        : JSON.stringify(user.notifications),
    ];
  }

  private writeUser(
    user: StoredUser,
    options: { replace?: boolean } = {},
  ): void {
    const columns = this.accountColumns(user);
    if (options.replace === true) {
      this.storage.db
        .prepare(
          `UPDATE qa_accounts
              SET email = ?, display_name = ?, role = ?, disabled = ?,
                  token_version = ?, created_at = ?, last_login_at = ?,
                  password_salt = ?, password_hash = ?, profile_json = ?,
                  starters_json = ?, qa_access_json = ?,
                  notifications_json = ?
            WHERE id = ?`,
        )
        .run(...columns, user.id);
      return;
    }
    // A new account lands after every account already stored, which is the
    // order the operator CLI and the console list them in.
    const next = this.storage.db
      .prepare("SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM qa_accounts")
      .get() as { next: number };
    this.storage.db
      .prepare(
        `INSERT INTO qa_accounts
           (id, seq, email, display_name, role, disabled, token_version,
            created_at, last_login_at, password_salt, password_hash,
            profile_json, starters_json, qa_access_json, notifications_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(user.id, next.next, ...columns);
  }

  private writeOwnership(sessionId: string, owner: StoredOwnership): void {
    if (this.chatDeletions.chatDeleted(sessionId))
      throw new QaAccountsError(
        "conversation-unknown",
        "This chat is unavailable.",
      );
    if (
      this.storage.db
        .prepare("SELECT 1 FROM qa_pending_session_removals WHERE session_id=?")
        .get(sessionId)
    )
      throw new QaAccountsError(
        "account-changed",
        "session removal is in progress",
      );
    const snapshotHash =
      owner.capabilitySnapshot === undefined
        ? null
        : this.writeSnapshot(owner.capabilitySnapshot);
    this.storage.db
      .prepare(
        `INSERT INTO qa_ownership
           (session_id, user_id, claimed_at, subrole_id, admin_preview, snapshot_hash)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(session_id) DO UPDATE SET
           user_id = excluded.user_id,
           claimed_at = excluded.claimed_at,
           subrole_id = excluded.subrole_id,
           admin_preview = excluded.admin_preview,
           snapshot_hash = excluded.snapshot_hash`,
      )
      .run(
        sessionId,
        owner.userId,
        owner.claimedAt,
        owner.subroleId ?? null,
        owner.adminPreview === true ? 1 : 0,
        snapshotHash,
      );
    const activations = owner.skillActivations ?? [];
    this.storage.db
      .prepare("DELETE FROM qa_skill_activations WHERE session_id = ?")
      .run(sessionId);
    const insert = this.storage.db.prepare(
      "INSERT INTO qa_skill_activations (session_id, seq, json) VALUES (?, ?, ?)",
    );
    activations.forEach((entry, index) => {
      insert.run(sessionId, index + 1, JSON.stringify(entry));
    });
    this.gcSnapshots();
  }

  /** One row per distinct policy; the digest is the policy's content. */
  private writeSnapshot(policy: QaEffectiveCapabilityPolicy): string {
    const hash = snapshotDigest(policy);
    this.storage.db
      .prepare(
        `INSERT INTO qa_snapshots (hash, json, first_seen_at) VALUES (?, ?, ?)
         ON CONFLICT(hash) DO NOTHING`,
      )
      .run(hash, JSON.stringify(policy), new Date().toISOString());
    return hash;
  }

  /** Drop snapshots no chat refers to any more, so the table cannot drift up. */
  private gcSnapshots(): void {
    this.storage.db
      .prepare(
        `DELETE FROM qa_snapshots
          WHERE hash NOT IN (
            SELECT snapshot_hash FROM qa_ownership
             WHERE snapshot_hash IS NOT NULL
          )`,
      )
      .run();
  }

  private parseLegacyFile(filePath: string, raw: string): AccountsFile {
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      (parsed as AccountsFile).version !== 1 ||
      typeof (parsed as AccountsFile).secret !== "string" ||
      !Array.isArray((parsed as AccountsFile).users)
    ) {
      throw new Error(
        `qa-accounts: ${filePath} is not a recognizable accounts file; refusing to import it`,
      );
    }
    const file = parsed as AccountsFile & {
      snapshots?: Record<string, QaEffectiveCapabilityPolicy>;
    };
    const snapshots = file.snapshots ?? {};
    const ownership: Record<string, StoredOwnership> = {};
    for (const [sessionId, entry] of Object.entries(file.ownership ?? {})) {
      const stored = entry as StoredOwnership & { snapshotRef?: string };
      const { snapshotRef, ...rest } = stored;
      if (snapshotRef === undefined) {
        ownership[sessionId] = rest;
        continue;
      }
      const snapshot = snapshots[snapshotRef];
      if (snapshot === undefined) {
        throw new Error(
          `qa-accounts: session ${sessionId} refers to missing capability snapshot ${snapshotRef}; refusing to import a corrupt accounts file`,
        );
      }
      ownership[sessionId] = { ...rest, capabilitySnapshot: snapshot };
    }
    return {
      version: 1,
      secret: file.secret,
      users: file.users,
      ownership,
    };
  }
}
