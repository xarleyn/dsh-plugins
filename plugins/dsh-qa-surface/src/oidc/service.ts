import { timingSafeEqual } from "node:crypto";
import * as oidc from "openid-client";
import type { QaAccounts, QaOidcRefreshContext } from "../accounts/store.js";
import type {
  QaAccountRole,
  QaAccountSession,
  QaOidcStart,
  ResolvedQaSurfaceConfig,
} from "../types.js";

const TRANSACTION_TTL_MS = 5 * 60_000;
const HANDOFF_TTL_MS = 60_000;
const MAX_PENDING = 200;

interface Transaction {
  readonly expiresAt: number;
  readonly verifier: string;
  readonly nonce: string;
  readonly completionKey: string;
  readonly generation: number;
  /** prompt=none renewal; a provider error returns to the gate, not a 400. */
  readonly silent: boolean;
  readonly chainStartedAt: number;
  readonly replaceSessionId?: string;
}

interface Identity {
  readonly issuer: string;
  readonly subject: string;
  readonly email: string;
  readonly displayName: string;
  readonly role: QaAccountRole;
  readonly expiresAt: number;
  readonly autoProvision: boolean;
  readonly refreshToken?: string;
  readonly refreshExpiresAt?: number;
  readonly chainStartedAt: number;
  readonly replaceSessionId?: string;
}

interface AcceptedClaims {
  readonly issuer: string;
  readonly subject: string;
  readonly email: string;
  readonly displayName: string;
  readonly role: QaAccountRole;
  readonly expiresAt: number;
}

interface Handoff {
  readonly identity: Identity;
  readonly completionKey: string;
  readonly expiresAt: number;
  readonly generation: number;
}

/** Read a JWT's exp without verifying it; provider tokens arrive over TLS. */
function jwtExpiresAt(token: string): number | null {
  try {
    const payload = JSON.parse(
      Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"),
    ) as { exp?: unknown };
    return typeof payload.exp === "number" && Number.isFinite(payload.exp)
      ? payload.exp * 1000
      : null;
  } catch {
    return null;
  }
}

/** A coarse refusal never carries provider responses, codes or tokens. */
export function oidcRefusal(): Error {
  return new Error(
    "Corporate sign-in failed. Please retry. (reason: forbidden)",
  );
}

function sameSecret(left: string, right: string): boolean {
  return (
    typeof left === "string" &&
    typeof right === "string" &&
    Buffer.byteLength(left) === Buffer.byteLength(right) &&
    timingSafeEqual(Buffer.from(left), Buffer.from(right))
  );
}

/** Authorization Code + PKCE with a browser-bound, single-use QA handoff. */
export class QaOidcService {
  private generation = 0;
  private key = "";
  private discovery: Promise<oidc.Configuration> | undefined;
  private readonly transactions = new Map<string, Transaction>();
  private readonly handoffs = new Map<string, Handoff>();
  private attempts: number[] = [];

  constructor(
    private readonly options: {
      config: () => ResolvedQaSurfaceConfig;
      accounts: () => QaAccounts | undefined;
      discover?: typeof oidc.discovery;
    },
  ) {}

  private sync(): ResolvedQaSurfaceConfig {
    const config = this.options.config();
    const settings = config.accounts.oidc;
    const secret = settings.clientSecretEnv
      ? process.env[settings.clientSecretEnv]
      : undefined;
    const key = JSON.stringify([
      settings,
      config.enabled,
      config.accounts.enabled,
      config.route.path,
      secret,
    ]);
    if (key !== this.key) {
      this.clear();
      this.key = key;
    }
    if (
      !config.enabled ||
      !config.accounts.enabled ||
      !settings.enabled ||
      (settings.clientSecretEnv && !secret)
    )
      throw oidcRefusal();
    return config;
  }

  clear(): void {
    this.generation++;
    this.discovery = undefined;
    this.transactions.clear();
    this.handoffs.clear();
  }

  private prune(): void {
    const now = Date.now();
    for (const [id, tx] of this.transactions)
      if (tx.expiresAt <= now) this.transactions.delete(id);
    for (const [id, item] of this.handoffs)
      if (item.expiresAt <= now) this.handoffs.delete(id);
    this.attempts = this.attempts.filter((at) => at > now - 60_000);
  }

  private client(config: ResolvedQaSurfaceConfig): Promise<oidc.Configuration> {
    if (!this.discovery) {
      const settings = config.accounts.oidc;
      const secret = settings.clientSecretEnv
        ? process.env[settings.clientSecretEnv]
        : undefined;
      const request = (this.options.discover ?? oidc.discovery)(
        new URL(settings.issuer),
        settings.clientId,
        secret ? { client_secret: secret } : {},
        secret ? oidc.ClientSecretBasic(secret) : oidc.None(),
        { timeout: 10 },
      ).then((client) => {
        // TLS token endpoint validation alone is insufficient for our persisted identity.
        oidc.enableNonRepudiationChecks(client);
        return client;
      });
      this.discovery = request;
      void request.catch(() => {
        if (this.discovery === request) this.discovery = undefined;
      });
    }
    return this.discovery;
  }

  async start(
    options: {
      readonly silent?: boolean;
      readonly chainStartedAt?: number;
      readonly replaceSessionId?: string;
    } = {},
  ): Promise<QaOidcStart> {
    try {
      const config = this.sync();
      if (options.silent) {
        const renewal = config.accounts.oidc.renewal;
        if (!renewal.enabled || !renewal.silent) throw oidcRefusal();
      }
      this.prune();
      if (
        this.attempts.length >= config.accounts.maxAuthAttemptsPerMinute ||
        this.transactions.size + this.handoffs.size >= MAX_PENDING
      )
        throw oidcRefusal();
      this.attempts.push(Date.now());
      const generation = this.generation;
      const client = await this.client(config);
      this.sync();
      if (generation !== this.generation) throw oidcRefusal();
      const verifier = oidc.randomPKCECodeVerifier();
      const state = oidc.randomState();
      const nonce = oidc.randomNonce();
      const completionKey = oidc.randomState();
      const challenge = await oidc.calculatePKCECodeChallenge(verifier);
      this.sync();
      if (generation !== this.generation) throw oidcRefusal();
      if (this.transactions.size + this.handoffs.size >= MAX_PENDING)
        throw oidcRefusal();
      const now = Date.now();
      const chainStartedAt =
        options.chainStartedAt === undefined
          ? now
          : Math.min(options.chainStartedAt, now);
      this.transactions.set(state, {
        verifier,
        nonce,
        completionKey,
        generation,
        silent: options.silent === true,
        chainStartedAt,
        ...(options.replaceSessionId === undefined
          ? {}
          : { replaceSessionId: options.replaceSessionId }),
        expiresAt: now + TRANSACTION_TTL_MS,
      });
      const authorizationUrl = oidc.buildAuthorizationUrl(client, {
        redirect_uri: config.accounts.oidc.redirectUri,
        scope: "openid profile email",
        response_mode: "query",
        code_challenge: challenge,
        code_challenge_method: "S256",
        state,
        nonce,
        ...(options.silent ? { prompt: "none" } : {}),
      });
      return { authorizationUrl: authorizationUrl.href, completionKey };
    } catch {
      throw oidcRefusal();
    }
  }

  /** Callback is reconstructed from configured origin, never Host/Forwarded headers. */
  async callback(requestUrl: string): Promise<string> {
    try {
      const config = this.sync();
      this.prune();
      const expected = new URL(config.accounts.oidc.redirectUri);
      const current = new URL(requestUrl, expected.origin);
      if (
        current.origin !== expected.origin ||
        current.pathname !== expected.pathname ||
        current.hash ||
        current.searchParams.getAll("state").length !== 1
      )
        throw oidcRefusal();
      const state = current.searchParams.get("state") ?? "";
      const tx = this.transactions.get(state);
      if (!tx || tx.generation !== this.generation) throw oidcRefusal();
      // Consume before network I/O: concurrent callbacks cannot redeem the same transaction.
      this.transactions.delete(state);
      if (current.searchParams.has("error")) {
        const error = current.searchParams.get("error") ?? "login_required";
        if (!tx.silent) throw oidcRefusal();
        return `${new URL(config.route.path, expected.origin).href}#qa-oidc-error=${encodeURIComponent(error)}`;
      }
      const client = await this.client(config);
      const tokens = await oidc.authorizationCodeGrant(client, current, {
        pkceCodeVerifier: tx.verifier,
        expectedState: state,
        expectedNonce: tx.nonce,
        idTokenExpected: true,
      });
      this.sync();
      if (tx.generation !== this.generation || tx.expiresAt <= Date.now())
        throw oidcRefusal();
      const accepted = this.acceptClaims(config, tokens.claims());
      const settings = config.accounts.oidc;
      const now = Date.now();
      const chainStartedAt = tx.chainStartedAt > 0 ? tx.chainStartedAt : now;
      const chainExpiresAt = settings.renewal.enabled
        ? chainStartedAt + settings.renewal.maxSessionSeconds * 1000
        : Number.POSITIVE_INFINITY;
      const expiresAt = Math.min(
        accepted.expiresAt,
        now + settings.sessionTtlSeconds * 1000,
        chainExpiresAt,
      );
      if (expiresAt <= now) throw oidcRefusal();
      const refreshToken =
        settings.renewal.enabled && settings.renewal.refresh
          ? tokens.refresh_token
          : undefined;
      const refreshExpiresAt =
        refreshToken === undefined
          ? undefined
          : (jwtExpiresAt(refreshToken) ??
            chainStartedAt + settings.renewal.maxSessionSeconds * 1000);
      const handoff = oidc.randomState();
      if (this.transactions.size + this.handoffs.size >= MAX_PENDING)
        throw oidcRefusal();
      this.handoffs.set(handoff, {
        completionKey: tx.completionKey,
        generation: tx.generation,
        expiresAt: Math.min(expiresAt, Date.now() + HANDOFF_TTL_MS),
        identity: {
          ...accepted,
          expiresAt,
          autoProvision: settings.autoProvision,
          ...(refreshToken === undefined ? {} : { refreshToken }),
          ...(refreshExpiresAt === undefined ? {} : { refreshExpiresAt }),
          chainStartedAt,
          ...(tx.replaceSessionId === undefined
            ? {}
            : { replaceSessionId: tx.replaceSessionId }),
        },
      });
      // Only an opaque one-time handle reaches the fragment; provider tokens stay server-side.
      return `${new URL(config.route.path, expected.origin).href}#qa-oidc=${encodeURIComponent(handoff)}`;
    } catch {
      throw oidcRefusal();
    }
  }

  /** One accepted ID token, reduced to the facts the account store needs. */
  private acceptClaims(
    config: ResolvedQaSurfaceConfig,
    claims: oidc.IDToken | undefined,
    expected?: { readonly issuer: string; readonly subject: string },
  ): AcceptedClaims {
    if (
      !claims ||
      claims.iss !== config.accounts.oidc.issuer ||
      typeof claims.sub !== "string" ||
      !claims.sub ||
      claims.sub.length > 512 ||
      claims.email_verified !== true ||
      typeof claims.email !== "string" ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(claims.email) ||
      claims.email.length > 254 ||
      (expected !== undefined &&
        (claims.iss !== expected.issuer || claims.sub !== expected.subject))
    )
      throw oidcRefusal();
    const resources = claims.resource_access as
      Record<string, { roles?: unknown }> | undefined;
    const settings = config.accounts.oidc;
    const rawRoles = resources?.[settings.clientId]?.roles;
    const roles = Array.isArray(rawRoles)
      ? rawRoles.filter((role): role is string => typeof role === "string")
      : [];
    if (settings.requiredRole && !roles.includes(settings.requiredRole))
      throw oidcRefusal();
    const role: QaAccountRole =
      settings.adminRole && roles.includes(settings.adminRole)
        ? "admin"
        : settings.reviewerRole && roles.includes(settings.reviewerRole)
          ? "reviewer"
          : "user";
    return {
      issuer: claims.iss,
      subject: claims.sub,
      email: claims.email.trim().toLowerCase(),
      displayName:
        typeof claims.name === "string" && claims.name.trim()
          ? claims.name.trim().slice(0, 200)
          : claims.email,
      role,
      expiresAt: claims.exp * 1000,
    };
  }

  /** Extend a live QA session with the provider refresh token, or refuse. */
  async refresh(token: string): Promise<QaAccountSession> {
    let context: QaOidcRefreshContext | undefined;
    try {
      const config = this.sync();
      const settings = config.accounts.oidc;
      if (!settings.renewal.enabled || !settings.renewal.refresh)
        throw oidcRefusal();
      const accounts = this.options.accounts();
      if (!accounts) throw oidcRefusal();
      context = accounts.oidcRefreshContext(token) ?? undefined;
      if (!context) throw oidcRefusal();
      const client = await this.client(config);
      const tokens = await oidc.refreshTokenGrant(client, context.refreshToken);
      this.sync();
      const accepted = this.acceptClaims(config, tokens.claims(), {
        issuer: context.issuer,
        subject: context.subject,
      });
      const now = Date.now();
      const chainStartedAt =
        context.chainStartedAt > 0 ? context.chainStartedAt : now;
      const expiresAt = Math.min(
        accepted.expiresAt,
        now + settings.sessionTtlSeconds * 1000,
        chainStartedAt + settings.renewal.maxSessionSeconds * 1000,
      );
      if (expiresAt <= now) throw oidcRefusal();
      const nextRefresh = settings.renewal.rotateRefreshToken
        ? (tokens.refresh_token ?? context.refreshToken)
        : context.refreshToken;
      const refreshExpiresAt =
        jwtExpiresAt(nextRefresh) ?? context.refreshExpiresAt;
      return accounts.commitOidcRefresh(
        context,
        {
          email: accepted.email,
          displayName: accepted.displayName,
          role: accepted.role,
          expiresAt,
        },
        nextRefresh,
        refreshExpiresAt,
      );
    } catch (error) {
      if (
        context !== undefined &&
        error instanceof oidc.ResponseBodyError &&
        error.error === "invalid_grant"
      ) {
        this.options
          .accounts()
          ?.clearOidcRefresh(context.sessionId, context.userId);
      }
      throw oidcRefusal();
    }
  }

  /** Start a prompt=none authorization request for a live QA session. */
  async startSilent(token: string): Promise<QaOidcStart> {
    try {
      const config = this.sync();
      const renewal = config.accounts.oidc.renewal;
      if (!renewal.enabled || !renewal.silent) throw oidcRefusal();
      const accounts = this.options.accounts();
      if (!accounts) throw oidcRefusal();
      const context = accounts.oidcSilentContext(token);
      if (!context) throw oidcRefusal();
      return await this.start({
        silent: true,
        chainStartedAt: context.chainStartedAt,
        replaceSessionId: context.sessionId,
      });
    } catch {
      throw oidcRefusal();
    }
  }

  /** Best-effort provider revocation; local logout never depends on it. */
  private async revokeProviderToken(
    config: ResolvedQaSurfaceConfig,
    token: string,
  ): Promise<void> {
    try {
      const client = await this.client(config);
      const endpoint = client.serverMetadata().revocation_endpoint;
      if (!endpoint) return;
      const settings = config.accounts.oidc;
      const secret = settings.clientSecretEnv
        ? process.env[settings.clientSecretEnv]
        : undefined;
      const body = new URLSearchParams({
        token,
        token_type_hint: "refresh_token",
      });
      const headers: Record<string, string> = {
        "content-type": "application/x-www-form-urlencoded",
      };
      if (secret) {
        const encoded = Buffer.from(
          `${encodeURIComponent(settings.clientId)}:${encodeURIComponent(secret)}`,
        ).toString("base64");
        headers.authorization = `Basic ${encoded}`;
      } else {
        body.set("client_id", settings.clientId);
      }
      await fetch(endpoint, {
        method: "POST",
        headers,
        body,
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      // A provider that refuses revocation must not keep the local session alive.
    }
  }

  complete(handoff: string, completionKey: string): QaAccountSession {
    this.sync();
    this.prune();
    const item = this.handoffs.get(handoff);
    if (
      !item ||
      item.generation !== this.generation ||
      !sameSecret(item.completionKey, completionKey)
    )
      throw oidcRefusal();
    this.handoffs.delete(handoff);
    const accounts = this.options.accounts();
    if (!accounts) throw oidcRefusal();
    try {
      return accounts.loginOidc(item.identity);
    } catch {
      throw oidcRefusal();
    }
  }

  async logout(token: string): Promise<string | null> {
    const config = this.sync();
    const accounts = this.options.accounts();
    if (!accounts) return null;
    const refreshToken = accounts.oidcRefreshForLogout(token);
    if (!accounts.logoutOidc(token)) return null;
    if (refreshToken !== undefined)
      await this.revokeProviderToken(config, refreshToken);
    try {
      const client = await this.client(config);
      if (!client.serverMetadata().end_session_endpoint) return null;
      return oidc.buildEndSessionUrl(client, {
        client_id: config.accounts.oidc.clientId,
        post_logout_redirect_uri: new URL(
          config.route.path,
          config.accounts.oidc.redirectUri,
        ).href,
      }).href;
    } catch {
      return null;
    }
  }
}
