// What an API key may do, for the server and the screens. The role of the person who made the key still applies on top.
export const API_SCOPES = ['read', 'write', 'publish', 'manage'] as const
export type ApiScope = (typeof API_SCOPES)[number]

export const API_KEY_PREFIX = 'glk_live_'
export const MAX_KEY_NAME = 60
/** Live keys one person can have in one brand. */
export const MAX_API_KEYS = 20

/** Requests one key can make in a window. */
export const API_RATE_LIMIT = 120
export const API_RATE_WINDOW_S = 60
