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

/** What a connect lets glendy do, picked before the platform's consent screen: any non-empty selection the platform
 *  offers (src/server/social/features.ts; on Instagram, always with `view`). `replies` is Instagram only, behind
 *  COMMENT_AUTO_REPLY_ENABLED. */
export const CONNECT_FEATURES = ['view', 'publish', 'replies'] as const
export type ConnectFeature = (typeof CONNECT_FEATURES)[number]

/** Where one feature stands on a connection (src/server/social/features.ts, accessOf). `on`: picked and granted. `off`:
 *  granted, but switched off in glendy. `ask`: not granted, so turning it on goes to the platform. `declined`: picked,
 *  but the platform's latest grant left it out. */
export type AccessState = 'on' | 'off' | 'ask' | 'declined'
/** What turning a feature on takes: a change in glendy only, a trip to the platform, or nothing glendy can do now (on
 *  already, or a selection the platform can't be asked for). */
export type AccessAllow = 'local' | 'platform' | null
