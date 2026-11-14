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
