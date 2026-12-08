/** Browser session renewal: provider refresh token and prompt=none re-auth. */
export interface QaOidcRenewalConfig {
  /** Master switch; renewal is off unless this is true. */
  readonly enabled?: boolean;
  /** Use the provider refresh token stored on the server. */
  readonly refresh?: boolean;
  /** Fall back to a prompt=none authorization request through the provider SSO. */
  readonly silent?: boolean;
  /** Renew when the QA token has at most this many seconds left. */
  readonly leewaySeconds?: number;
  /** Ceiling on one sign-in chain, including every renewal, in seconds. */
  readonly maxSessionSeconds?: number;
  /** Silent re-auth start attempts before the gate is shown. */
  readonly silentMaxAttempts?: number;
  /** Delay between silent re-auth start attempts, in seconds. */
  readonly silentRetrySeconds?: number;
  /** Store the new provider refresh token when Keycloak rotates it. */
  readonly rotateRefreshToken?: boolean;
}

/** Server OIDC configuration. Secrets are referenced by environment name only. */
export interface QaOidcConfig {
  readonly enabled?: boolean;
  readonly issuer?: string;
  readonly clientId?: string;
  readonly clientSecretEnv?: string;
  /** Exact public HTTPS callback URL, including any reverse proxy prefix. */
  readonly redirectUri?: string;
  readonly buttonLabel?: string;
  readonly autoProvision?: boolean;
  /** Client roles included in the signed ID token's resource_access claim. */
  readonly requiredRole?: string;
  readonly adminRole?: string;
  readonly reviewerRole?: string;
  /** Upper bound on QA access before another OIDC authentication. */
  readonly sessionTtlSeconds?: number;
  /** Session renewal, off by default; both mechanisms are closed by flags. */
  readonly renewal?: QaOidcRenewalConfig;
}

export interface ResolvedQaOidcRenewalConfig {
  readonly enabled: boolean;
  readonly refresh: boolean;
  readonly silent: boolean;
  readonly leewaySeconds: number;
  readonly maxSessionSeconds: number;
  readonly silentMaxAttempts: number;
  readonly silentRetrySeconds: number;
  readonly rotateRefreshToken: boolean;
}

export interface ResolvedQaOidcConfig {
  readonly enabled: boolean;
  readonly issuer: string;
  readonly clientId: string;
  readonly clientSecretEnv: string;
  readonly redirectUri: string;
  readonly buttonLabel: string;
  readonly autoProvision: boolean;
  readonly requiredRole: string;
  readonly adminRole: string;
  readonly reviewerRole: string;
  readonly sessionTtlSeconds: number;
  readonly renewal: ResolvedQaOidcRenewalConfig;
}

/** The browser retains completionKey in sessionStorage before leaving QA. */
export interface QaOidcStart {
  readonly authorizationUrl: string;
  readonly completionKey: string;
}
