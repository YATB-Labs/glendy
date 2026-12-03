// Shared by the connect flow (server) and the connect cards (client).
export const CONNECT_ERRORS = [
  'denied',
  'missing_scope',
  'no_accounts',
  'already_connected',
  'expired',
  'platform_unavailable',
  'rate_limited',
  'unknown',
] as const
export type ConnectError = (typeof CONNECT_ERRORS)[number]

/** What a connect lets glendy do, picked before the platform's consent screen. `view` is always on: every connect
 *  imports the account's posts. `replies` is Instagram only, behind COMMENT_AUTO_REPLY_ENABLED. */
export const CONNECT_FEATURES = ['view', 'publish', 'replies'] as const
export type ConnectFeature = (typeof CONNECT_FEATURES)[number]
