/**
 * Coarse, wire-safe account failure codes. They ride the `(reason: <code>)`
 * marker pattern the attestation path established; the browser maps them to
 * audience-safe copy and the precise cause stays in the Host logs.
 */
export type QaAccountsErrorReason =
  | "auth-required"
  | "admin-required"
  | "forbidden"
  | "invalid-credentials"
  /** The signed-in user typed a current password that does not match. */
  | "invalid-current-password"
  | "account-disabled"
  | "account-unknown"
  | "account-removal-pending"
  | "account-changed"
  | "last-admin"
  | "conversation-list-incomplete"
  | "email-taken"
  | "invalid-email"
  | "invalid-display-name"
  | "invalid-profile"
  | "profile-disabled"
  | "invalid-starters"
  | "starters-disabled"
  /** The notifications payload named a channel that is not a yes or a no. */
  | "invalid-notifications"
  /** The endpoint this credential is for is switched off on this deployment. */
  | "integration-disabled"
  | "invalid-role"
  | "weak-password"
  | "registration-disabled"
  | "rate-limited"
  | "session-owned-elsewhere"
  /** The conversation a deletion names is not one this deployment knows. */
  | "conversation-unknown"
  /** The Harness still holds the conversation open, so its log would come back. */
  | "conversation-live"
  | "conversation-shared"
  /** This deployment cannot remove stored conversations at all. */
  | "conversation-not-removable"
  /** The record an operator edited is no longer the one stored. */
  | "memory-record-unknown"
  | "memory-record-stale"
  | "memory-already-published"
  | "memory-publish-unavailable"
  /** Expert memory is not reachable: no plugin composed it, or its store is down. */
  | "memory-unavailable"
  | "invalid-maintenance"
  | "maintenance-changed"
  /** The Host refused the memory edit itself, not who asked for it. */
  | "invalid-memory";

export class QaAccountsError extends Error {
  constructor(
    readonly reason: QaAccountsErrorReason,
    message: string,
  ) {
    super(message);
    this.name = "QaAccountsError";
  }
}
