import { sql } from 'drizzle-orm'
import { check, foreignKey, index, integer, primaryKey, real, sqliteTable, text, unique, uniqueIndex, type AnySQLiteColumn } from 'drizzle-orm/sqlite-core'
import { CONNECT_FEATURES } from '#/lib/connect'
import { REPLY_DM_MODES, REPLY_RULE_STATUSES, REPLY_SEND_STATES, REPLY_TARGETS, REPLY_TRIGGERS, type ReplyFailure } from '#/lib/replies'
import type { McpClientInfo } from '#/lib/agent-actor'
import type { CarouselError, CarouselProgress, ConversionError, ExportError, PhotoEditError, PostError } from '#/lib/carousel'
import type { FontName } from '#/lib/fonts'
import type { Category } from '#/lib/changelog'
import type { Aspect, CarouselDoc, Op, Slide } from '#/lib/carousel-doc'
import { POST_SOURCES, type PublishError } from '#/lib/publish'
import { NOTIFICATION_TYPES } from '#/lib/notifications'
import { INVITE_STATUSES, ROLES } from '#/lib/team'
import { SHARE_ACCESS, SHARE_ROLES } from '#/lib/video-share'
import type { ApiScope } from '#/lib/api-keys'
import { WAITLIST_SOURCES } from '#/lib/waitlist'
import { SUBSCRIPTION_STATUSES, TOPUP_STATUSES } from '#/lib/billing'
import type { ImageError, ImageSettings } from '#/lib/image-models'
import type { StoredModelMessage } from '#/server/carousel/conversations'

const timestamps = {
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
    .notNull()
    .default(sql`(unixepoch() * 1000)`)
    .$onUpdate(() => new Date()),
}

// The landing page's waitlist from before sign-ups opened: one row per address, lowercased, and the form it came from.
export const waitlist = sqliteTable('waitlist', {
  id: text('id').primaryKey(),
  email: text('email').notNull().unique(),
  source: text('source', { enum: WAITLIST_SOURCES }).notNull(),
  createdAt: timestamps.createdAt,
})

// Better Auth core tables. Property names must match Better Auth's field names.
export const user = sqliteTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: integer('email_verified', { mode: 'boolean' })
    .notNull()
    .default(false),
  image: text('image'),
  // Retired one-time starter grant claim (kept for existing rows; nothing reads or writes it).
  starterGrantClaimedAt: integer('starter_grant_claimed_at', { mode: 'timestamp_ms' }),
  starterGrantBrandId: text('starter_grant_brand_id'),
  ...timestamps,
})

export const session = sqliteTable(
  'session',
  {
    id: text('id').primaryKey(),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    token: text('token').notNull().unique(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    ...timestamps,
  },
  (t) => [index('session_user_id_idx').on(t.userId)],
)

export const account = sqliteTable(
  'account',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: integer('access_token_expires_at', {
      mode: 'timestamp_ms',
    }),
    refreshTokenExpiresAt: integer('refresh_token_expires_at', {
      mode: 'timestamp_ms',
    }),
    scope: text('scope'),
    password: text('password'),
    ...timestamps,
  },
  (t) => [index('account_user_id_idx').on(t.userId)],
)

export const verification = sqliteTable(
  'verification',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    ...timestamps,
  },
  (t) => [index('verification_identifier_idx').on(t.identifier)],
)

// Enumerations. Each tuple is the TypeScript type; each lookup table makes D1 reject unknown values.
// Adding a value is a tuple change plus an INSERT migration. Never a CHECK: changing one rebuilds the table,
// and on D1 a rebuild cascade-deletes child rows (see README, "Never rebuild a referenced table").
const lookupTable = <const T extends readonly [string, ...string[]]>(name: string, values: T) =>
  sqliteTable(name, { code: text('code', { enum: values }).primaryKey() })

// 'invited' is someone who joined a team and was never asked.
export const USE_CASES = ['creator', 'manager', 'exploring', 'invited'] as const
export type UseCase = (typeof USE_CASES)[number]
export const useCase = lookupTable('use_case', USE_CASES)

export const REFERRAL_SOURCES = [
  'tiktok',
  'instagram',
  'youtube',
  'x',
  'linkedin',
  'search',
  'friend',
  'podcast_newsletter',
  'other',
] as const
export type ReferralSource = (typeof REFERRAL_SOURCES)[number]
export const referralSource = lookupTable('referral_source', REFERRAL_SOURCES)

export const brandRole = lookupTable('brand_role', ROLES)
export const brandInviteStatus = lookupTable('brand_invite_status', INVITE_STATUSES)
export const notificationType = lookupTable('notification_type', NOTIFICATION_TYPES)

export const PLATFORMS = ['tiktok', 'instagram', 'facebook', 'youtube'] as const
export const platform = lookupTable('platform', PLATFORMS)

export const CONNECTION_STATUSES = ['active', 'needs_reauth', 'revoked', 'disconnected'] as const
export const connectionStatus = lookupTable('connection_status', CONNECTION_STATUSES)

export const OAUTH_RETURN_TOS = ['onboarding', 'app', 'settings', 'replies', 'publish'] as const
export const oauthReturnTo = lookupTable('oauth_return_to', OAUTH_RETURN_TOS)

// What a connect lets glendy do (src/lib/connect.ts). Each feature maps to scopes in src/server/social/features.ts.
export const connectFeature = lookupTable('connect_feature', CONNECT_FEATURES)

// Comment auto-replies (src/lib/replies.ts, docs/design/auto-replies.md).
export const replyTarget = lookupTable('reply_target', REPLY_TARGETS)
export const replyTrigger = lookupTable('reply_trigger', REPLY_TRIGGERS)
export const replyRuleStatus = lookupTable('reply_rule_status', REPLY_RULE_STATUSES)
export const replyDmMode = lookupTable('reply_dm_mode', REPLY_DM_MODES)
export const replySendState = lookupTable('reply_send_state', REPLY_SEND_STATES)

// TikTok lists videos; Instagram adds images and carousels; Facebook Pages also post text and links.
export const POST_MEDIA_TYPES = ['video', 'image', 'carousel', 'text', 'link'] as const
export const postMediaType = lookupTable('post_media_type', POST_MEDIA_TYPES)

// Where an Instagram post lives (its media_product_type). Null on other platforms.
export const POST_SURFACES = ['feed', 'reel'] as const
export const postSurface = lookupTable('post_surface', POST_SURFACES)

export const MEDIA_KINDS = ['video', 'image'] as const
export const mediaKind = lookupTable('media_kind', MEDIA_KINDS)

export const MEDIA_STATUSES = ['uploading', 'ready'] as const
export const mediaStatus = lookupTable('media_status', MEDIA_STATUSES)

// (preparing →) (scheduled →) queued → uploading → processing → published. A carousel's job is `preparing` while its
// export renders; a scheduled post waits in `scheduled` until its scheduled_at arrives. `failed` means the platform
// definitely has no post; `unconfirmed` means it may have one (an error after it took the media, or polling gave up),
// so never retry blindly.
export const PUBLISH_STATUSES = ['preparing', 'scheduled', 'queued', 'uploading', 'processing', 'published', 'failed', 'unconfirmed'] as const
export const publishStatus = lookupTable('publish_status', PUBLISH_STATUSES)

// Where a post's media came from: a carousel made in glendy, or files the creator uploaded.
export const postSource = lookupTable('post_source', POST_SOURCES)

// What a downloaded file is to its post. `audio` is Instagram's separate music track.
export const ASSET_ROLES = ['video', 'image', 'audio', 'cover'] as const
export const assetRole = lookupTable('asset_role', ASSET_ROLES)

// queued → scraping → downloading → (a video: transcribing → storyboarding) → ready, or failed from any of them.
// A post nobody asked to process has none (docs/design/video-to-carousel.md).
export const POST_PROCESS_STATUSES = ['queued', 'scraping', 'downloading', 'transcribing', 'storyboarding', 'ready', 'failed'] as const
export const postProcessStatus = lookupTable('post_process_status', POST_PROCESS_STATUSES)

// A conversion waits (queued) while its post is processed, then ends ready or failed. Clients see the post's stage.
export const CONVERSION_STATUSES = ['queued', 'ready', 'failed'] as const
export const conversionStatus = lookupTable('conversion_status', CONVERSION_STATUSES)

// generating → draft, or failed → generating again under a new attempt (docs/design/carousel-editor.md).
export const CAROUSEL_STATUSES = ['generating', 'draft', 'failed'] as const
export const carouselStatus = lookupTable('carousel_status', CAROUSEL_STATUSES)

// Who wrote a carousel revision. `system` writes the generated draft; `mcp` writes external agent calls.
export const ACTOR_VIAS = ['web', 'system', 'mcp', 'api'] as const
export const actorVia = lookupTable('actor_via', ACTOR_VIAS)

// Where a slide photo came from. `upload` and `generated` come later.
export const PHOTO_ORIGINS = ['frame', 'edit', 'library', 'import'] as const
export const photoOrigin = lookupTable('photo_origin', PHOTO_ORIGINS)

// Who said a carousel conversation message: the creator, or Glendy (with its tool calls).
export const MESSAGE_ROLES = ['user', 'assistant'] as const
export const messageRole = lookupTable('message_role', MESSAGE_ROLES)

// The brand media library: pictures a brand keeps to put on slides, and the videos and other files it put on comments.
// `upload` is the only origin so far.
export const BRAND_ASSET_KINDS = ['photo', 'video', 'file'] as const
export const brandAssetKind = lookupTable('brand_asset_kind', BRAND_ASSET_KINDS)
export const BRAND_ASSET_ORIGINS = ['upload'] as const
export const brandAssetOrigin = lookupTable('brand_asset_origin', BRAND_ASSET_ORIGINS)
export const BRAND_ASSET_STATUSES = ['uploading', 'processing', 'ready', 'failed'] as const
export const brandAssetStatus = lookupTable('brand_asset_status', BRAND_ASSET_STATUSES)
// Who named a library asset when it no longer shows its file name: Glendy, from the picture, or the creator.
export const ASSET_NAME_SOURCES = ['generated', 'user'] as const
export const assetNameSource = lookupTable('asset_name_source', ASSET_NAME_SOURCES)
export const ASSET_ANALYSIS_STATUSES = ['queued', 'working', 'ready', 'failed'] as const
export const assetAnalysisStatus = lookupTable('asset_analysis_status', ASSET_ANALYSIS_STATUSES)

export const PHOTO_EDIT_STATUSES = ['working', 'ready', 'failed', 'cancelled'] as const
export const photoEditStatus = lookupTable('photo_edit_status', PHOTO_EDIT_STATUSES)

export const CAROUSEL_EXPORT_STATUSES = ['rendering', 'ready', 'failed'] as const
export const carouselExportStatus = lookupTable('carousel_export_status', CAROUSEL_EXPORT_STATUSES)

// The chat, takes and questions of the built-in agent Glendy once had. Nothing reads or writes these tables now.
export const TAKE_REQUEST_STATUSES = ['planning', 'planned', 'failed'] as const
export const takeRequestStatus = lookupTable('take_request_status', TAKE_REQUEST_STATUSES)
export const TAKE_STATUSES = ['writing', 'ready', 'failed'] as const
export const takeStatus = lookupTable('take_status', TAKE_STATUSES)
export const TAKE_ORIGINS = ['original', 'generated'] as const
export const takeOrigin = lookupTable('take_origin', TAKE_ORIGINS)
export const QUESTION_STATUSES = ['waiting', 'answered', 'replied', 'skipped', 'expired'] as const
export const questionStatus = lookupTable('question_status', QUESTION_STATUSES)
export const byomSubscriptionStatus = lookupTable('byom_subscription_status', SUBSCRIPTION_STATUSES)
// Internal weekly usage alerts (src/server/billing/weekly-usage.ts): every 100k calls, and once past 1M in a week.
export const AGENT_CALL_ALERT_KINDS = ['milestone', 'exceeded_1m'] as const
export const agentCallAlertKind = lookupTable('agent_call_alert_kind', AGENT_CALL_ALERT_KINDS)

// The prepaid wallet (src/server/billing/wallet.ts). An image takes a hold for an estimate of its cost, then a settlement
// gives back or takes the difference to its real cost, which is 0 when the image fails.
export const WALLET_ENTRY_TYPES = ['topup', 'image_hold', 'image_settle'] as const
export const walletEntryType = lookupTable('wallet_entry_type', WALLET_ENTRY_TYPES)
export const walletTopupStatus = lookupTable('wallet_topup_status', TOPUP_STATUSES)
export const IMAGE_GENERATION_STATUSES = ['generating', 'ready', 'failed'] as const
export const imageGenerationStatus = lookupTable('image_generation_status', IMAGE_GENERATION_STATUSES)

// A video project is worked on (active) or put away (archived), which the default list leaves out. Nothing is deleted.
export const VIDEO_STATUSES = ['active', 'archived'] as const
export const videoStatus = lookupTable('video_status', VIDEO_STATUSES)
export const VIDEO_ASSET_KINDS = ['raw_footage', 'audio', 'image', 'document', 'other'] as const
export const videoAssetKind = lookupTable('video_asset_kind', VIDEO_ASSET_KINDS)
export const videoShareAccess = lookupTable('video_share_access', SHARE_ACCESS)
export const videoShareRole = lookupTable('video_share_role', SHARE_ROLES)

// What a photo edit does. Free text, not a lookup table, like error codes.
export const PHOTO_EDITS = ['remove_captions'] as const

export const LOOKUP_TABLES = [
  [useCase, USE_CASES],
  [referralSource, REFERRAL_SOURCES],
  [brandRole, ROLES],
  [brandInviteStatus, INVITE_STATUSES],
  [platform, PLATFORMS],
  [connectionStatus, CONNECTION_STATUSES],
  [oauthReturnTo, OAUTH_RETURN_TOS],
  [connectFeature, CONNECT_FEATURES],
  [replyTarget, REPLY_TARGETS],
  [replyTrigger, REPLY_TRIGGERS],
  [replyRuleStatus, REPLY_RULE_STATUSES],
  [replyDmMode, REPLY_DM_MODES],
  [replySendState, REPLY_SEND_STATES],
  [postMediaType, POST_MEDIA_TYPES],
  [postSurface, POST_SURFACES],
  [mediaKind, MEDIA_KINDS],
  [mediaStatus, MEDIA_STATUSES],
  [publishStatus, PUBLISH_STATUSES],
  [postSource, POST_SOURCES],
  [assetRole, ASSET_ROLES],
  [postProcessStatus, POST_PROCESS_STATUSES],
  [conversionStatus, CONVERSION_STATUSES],
  [carouselStatus, CAROUSEL_STATUSES],
  [actorVia, ACTOR_VIAS],
  [photoOrigin, PHOTO_ORIGINS],
  [photoEditStatus, PHOTO_EDIT_STATUSES],
  [carouselExportStatus, CAROUSEL_EXPORT_STATUSES],
  [messageRole, MESSAGE_ROLES],
  [brandAssetKind, BRAND_ASSET_KINDS],
  [brandAssetOrigin, BRAND_ASSET_ORIGINS],
  [brandAssetStatus, BRAND_ASSET_STATUSES],
  [assetNameSource, ASSET_NAME_SOURCES],
  [assetAnalysisStatus, ASSET_ANALYSIS_STATUSES],
  [takeRequestStatus, TAKE_REQUEST_STATUSES],
  [takeStatus, TAKE_STATUSES],
  [takeOrigin, TAKE_ORIGINS],
  [questionStatus, QUESTION_STATUSES],
  [byomSubscriptionStatus, SUBSCRIPTION_STATUSES],
  [agentCallAlertKind, AGENT_CALL_ALERT_KINDS],
  [walletEntryType, WALLET_ENTRY_TYPES],
  [walletTopupStatus, TOPUP_STATUSES],
  [imageGenerationStatus, IMAGE_GENERATION_STATUSES],
  [videoStatus, VIDEO_STATUSES],
  [videoAssetKind, VIDEO_ASSET_KINDS],
  [videoShareAccess, SHARE_ACCESS],
  [videoShareRole, SHARE_ROLES],
] as const

// App-owned onboarding state, one row per user. Absent row means onboarding not started.
export const profile = sqliteTable('profile', {
  userId: text('user_id')
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  displayName: text('display_name').notNull(),
  useCase: text('use_case', { enum: USE_CASES })
    .notNull()
    .references(() => useCase.code),
  // Null for users who finished onboarding before the question existed.
  referralSource: text('referral_source', { enum: REFERRAL_SOURCES }).references(() => referralSource.code),
  referralDetail: text('referral_detail'),
  productUpdates: integer('product_updates', { mode: 'boolean' })
    .notNull()
    .default(false),
  onboardingCompletedAt: integer('onboarding_completed_at', {
    mode: 'timestamp_ms',
  }),
  // When the newest release the user has seen in What's new was published; null until they first see one.
  whatsNewSeenAt: integer('whats_new_seen_at', { mode: 'timestamp_ms' }),
  ...timestamps,
})

// What a user has done in onboarding that no other row shows. Apart from `profile`, whose row means About you is saved.
export const onboardingProgress = sqliteTable('onboarding_progress', {
  userId: text('user_id')
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  // The id of the welcome story screen they last saw (WELCOME_SCREENS). It may name a screen that is gone since.
  welcomeScreen: text('welcome_screen'),
  welcomeCompletedAt: integer('welcome_completed_at', { mode: 'timestamp_ms' }),
  // When they left the connect step by Continue or Skip for now.
  connectPassedAt: integer('connect_passed_at', { mode: 'timestamp_ms' }),
  ...timestamps,
})

// What Glendy makes content for. Owns its social connections. `owner_user_id` is who created it and grants nothing: who may
// use a brand is brand_member. A trigger adds the creator there as an owner.
export const brand = sqliteTable(
  'brand',
  {
    id: text('id').primaryKey(),
    ownerUserId: text('owner_user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    // Nothing reads or writes `colors` and `fonts`. They hold what creators saved in the brand kit, which was removed.
    colors: text('colors', { mode: 'json' }).$type<string[]>().notNull().default(sql`'[]'`),
    fonts: text('fonts', { mode: 'json' }).$type<FontName[]>().notNull().default(sql`'[]'`),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('brand_owner_name_unique').on(t.ownerUserId, sql`lower(${t.name})`),
    check('brand_name_length', sql`length(trim(${t.name})) BETWEEN 1 AND 80`),
  ],
)

const ms = (name: string) => integer(name, { mode: 'timestamp_ms' })

// Who may use a brand, and their role in it (src/lib/team.ts). Triggers in migration 0100 refuse, as `last_owner`, a change
// that leaves a brand without an owner.
export const brandMember = sqliteTable(
  'brand_member',
  {
    brandId: text('brand_id')
      .notNull()
      .references(() => brand.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    role: text('role', { enum: ROLES })
      .notNull()
      .references(() => brandRole.code),
    ...timestamps,
  },
  (t) => [primaryKey({ columns: [t.brandId, t.userId] }), index('brand_member_user_idx').on(t.userId, t.createdAt)],
)

// An invite to a brand, for one email. Only the hash of its token is kept; the token is in the email. An expired invite is a
// `pending` one whose `expires_at` has passed.
export const brandInvite = sqliteTable(
  'brand_invite',
  {
    id: text('id').primaryKey(),
    brandId: text('brand_id')
      .notNull()
      .references(() => brand.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    role: text('role', { enum: ROLES })
      .notNull()
      .references(() => brandRole.code),
    tokenHash: text('token_hash').notNull().unique(),
    status: text('status', { enum: INVITE_STATUSES })
      .notNull()
      .references(() => brandInviteStatus.code),
    invitedByUserId: text('invited_by_user_id').references(() => user.id, { onDelete: 'set null' }),
    expiresAt: ms('expires_at').notNull(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('brand_invite_pending_unique').on(t.brandId, t.email).where(sql`${t.status} = 'pending'`),
    index('brand_invite_email_idx').on(t.email, t.status),
  ],
)

// Hub: one row per real platform account, shared by every brand that connects it.
export const socialAccount = sqliteTable(
  'social_account',
  {
    id: text('id').primaryKey(),
    platform: text('platform', { enum: PLATFORMS })
      .notNull()
      .references(() => platform.code),
    // The id that is the same across apps: TikTok union_id, Instagram user_id, Facebook Page id.
    platformAccountId: text('platform_account_id').notNull(),
    // The per-app id webhooks send: TikTok open_id, Instagram app-scoped id. Null for Facebook Pages.
    appUserId: text('app_user_id'),
    handle: text('handle'),
    displayName: text('display_name'),
    // Platform CDN URL (signed and short-lived), kept as source metadata.
    avatarUrl: text('avatar_url'),
    // Glendy's copy of the profile picture in the MEDIA bucket, overwritten on connect and every sync.
    avatarKey: text('avatar_key'),
    // When avatarKey was last written, used to cache-bust the avatar URL when a profile picture changes.
    avatarUpdatedAt: ms('avatar_updated_at'),
    bio: text('bio'),
    profileUrl: text('profile_url'),
    isVerified: integer('is_verified', { mode: 'boolean' }),
    // The latest counts. account_metric_snapshot keeps their history.
    followerCount: integer('follower_count'),
    followingCount: integer('following_count'),
    likesCount: integer('likes_count'),
    postCount: integer('post_count'),
    // Null until the first sync finishes, which is how the UI tells an import is still running.
    lastSyncedAt: ms('last_synced_at'),
    ...timestamps,
  },
  (t) => [
    unique('social_account_platform_account_unique').on(t.platform, t.platformAccountId),
    unique('social_account_id_platform_unique').on(t.id, t.platform),
    uniqueIndex('social_account_app_user_idx')
      .on(t.platform, t.appUserId)
      .where(sql`${t.appUserId} IS NOT NULL`),
  ],
)

// Spoke: a brand's authorization of a hub account.
export const socialConnection = sqliteTable(
  'social_connection',
  {
    id: text('id').primaryKey(),
    brandId: text('brand_id')
      .notNull()
      .references(() => brand.id, { onDelete: 'cascade' }),
    socialAccountId: text('social_account_id').notNull(),
    // Copied from the hub; the composite foreign key keeps the two equal.
    platform: text('platform', { enum: PLATFORMS }).notNull(),
    status: text('status', { enum: CONNECTION_STATUSES })
      .notNull()
      .references(() => connectionStatus.code),
    // Space-separated, as granted.
    scopes: text('scopes').notNull(),
    connectedByUserId: text('connected_by_user_id')
      .notNull()
      .references(() => user.id),
    statusChangedAt: ms('status_changed_at').notNull(),
    // Set when glendy asks Meta to send this Instagram account's comments and messages (subscribed_apps), cleared when
    // Meta confirms. Still set means unconfirmed: /replies offers Try again (src/server/replies/access.ts).
    repliesSubscriptionPending: ms('replies_subscription_pending'),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      columns: [t.socialAccountId, t.platform],
      foreignColumns: [socialAccount.id, socialAccount.platform],
    }).onDelete('cascade'),
    // Any number of accounts per platform, but each account at most once live per brand.
    uniqueIndex('social_connection_brand_account_live')
      .on(t.brandId, t.socialAccountId)
      .where(sql`${t.status} <> 'disconnected'`),
    index('social_connection_account_idx').on(t.socialAccountId, t.status),
  ],
)

export const SYNC_STATUSES = ['running', 'complete', 'failed'] as const
export type SyncStatus = (typeof SYNC_STATUSES)[number]
export const syncStatus = lookupTable('sync_status', SYNC_STATUSES)

export const SYNC_TRIGGERS = ['connect', 'refresh', 'cron'] as const
export type SyncTrigger = (typeof SYNC_TRIGGERS)[number]
export const syncTrigger = lookupTable('sync_trigger', SYNC_TRIGGERS)

// The ledger of account syncs, and the dedupe lock: `id` is also the AccountSyncWorkflow instance id, and the partial
// unique index allows one running sync per account. `error` is a short machine code (a PlatformError kind, `stale`,
// `start_failed`, `superseded`), never platform text.
export const accountSync = sqliteTable(
  'account_sync',
  {
    id: text('id').primaryKey(),
    socialAccountId: text('social_account_id')
      .notNull()
      .references(() => socialAccount.id, { onDelete: 'cascade' }),
    trigger: text('trigger', { enum: SYNC_TRIGGERS })
      .notNull()
      .references(() => syncTrigger.code),
    status: text('status', { enum: SYNC_STATUSES })
      .notNull()
      .references(() => syncStatus.code),
    error: text('error'),
    posts: integer('posts'),
    startedAt: ms('started_at').notNull(),
    finishedAt: ms('finished_at'),
  },
  (t) => [
    index('account_sync_account_started_idx').on(t.socialAccountId, t.startedAt),
    uniqueIndex('account_sync_running_unique').on(t.socialAccountId).where(sql`${t.status} = 'running'`),
  ],
)

// Sealed OAuth tokens. A row exists only while its connection is active (triggers in migration 0002).
// Read and written only by src/server/social/tokens.ts.
export const connectionToken = sqliteTable(
  'connection_token',
  {
    connectionId: text('connection_id')
      .primaryKey()
      .references(() => socialConnection.id, { onDelete: 'cascade' }),
    accessToken: text('access_token').notNull(),
    // Null only for Facebook Page tokens, which don't expire.
    accessExpiresAt: ms('access_expires_at'),
    // Null for Instagram, which refreshes the access token itself.
    refreshToken: text('refresh_token'),
    refreshExpiresAt: ms('refresh_expires_at'),
    issuedAt: ms('issued_at').notNull(),
    refreshLeaseUntil: ms('refresh_lease_until'),
    ...timestamps,
  },
  (t) => [
    check('connection_token_refresh_pair', sql`(${t.refreshToken} IS NULL) = (${t.refreshExpiresAt} IS NULL)`),
  ],
)

// One row per OAuth attempt. Single-use (DELETE ... RETURNING), 10-minute TTL.
export const oauthState = sqliteTable('oauth_state', {
  state: text('state').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  brandId: text('brand_id')
    .notNull()
    .references(() => brand.id, { onDelete: 'cascade' }),
  platform: text('platform', { enum: PLATFORMS })
    .notNull()
    .references(() => platform.code),
  // Where the callback sends the user: an enum, never a URL.
  returnTo: text('return_to', { enum: OAUTH_RETURN_TOS })
    .notNull()
    .references(() => oauthReturnTo.code),
  expiresAt: ms('expires_at').notNull(),
})

// The features an OAuth attempt asked for. Read before its state is consumed, and deleted with it.
export const oauthStateFeature = sqliteTable(
  'oauth_state_feature',
  {
    state: text('state')
      .notNull()
      .references(() => oauthState.state, { onDelete: 'cascade' }),
    feature: text('feature', { enum: CONNECT_FEATURES })
      .notNull()
      .references(() => connectFeature.code),
  },
  (t) => [primaryKey({ columns: [t.state, t.feature] })],
)

// The features the user picked for a connection, as of its latest connect. They decide what each feature may use
// (effectiveScopes), health compares the stored scopes with them, and a reconnect asks for them again. A connection
// made before migration 0023 has none (connectionFeatures in src/server/social/features.ts).
export const socialConnectionFeature = sqliteTable(
  'social_connection_feature',
  {
    connectionId: text('connection_id')
      .notNull()
      .references(() => socialConnection.id, { onDelete: 'cascade' }),
    feature: text('feature', { enum: CONNECT_FEATURES })
      .notNull()
      .references(() => connectFeature.code),
  },
  (t) => [primaryKey({ columns: [t.connectionId, t.feature] })],
)

// Hub: one row per platform post, shared by everything that uses it: a brand's own synced posts and posts pasted by URL.
// social_account_id is set when the author is an account Glendy knows; a pasted post may have none.
export const post = sqliteTable(
  'post',
  {
    id: text('id').primaryKey(),
    platform: text('platform', { enum: PLATFORMS })
      .notNull()
      .references(() => platform.code),
    socialAccountId: text('social_account_id'),
    // The platform's own id: the TikTok video id, the Instagram Graph media id for synced posts.
    // shortcut: a pasted Instagram post is keyed by its shortcode, so an own Instagram post pasted by URL gets a second
    // row; store the shortcode for synced posts when that matters.
    platformPostId: text('platform_post_id').notNull(),
    permalink: text('permalink').notNull(),
    authorHandle: text('author_handle'),
    // Null until a pasted post is scraped.
    mediaType: text('media_type', { enum: POST_MEDIA_TYPES }).references(() => postMediaType.code),
    surface: text('surface', { enum: POST_SURFACES }).references(() => postSurface.code),
    title: text('title'),
    caption: text('caption'),
    durationMs: integer('duration_ms'),
    width: integer('width'),
    height: integer('height'),
    embedUrl: text('embed_url'),
    isAiGenerated: integer('is_ai_generated', { mode: 'boolean' }),
    // Null until a pasted post is scraped.
    postedAt: ms('posted_at'),
    // Short-lived platform URLs (TikTok: 6 hours), so each sync rewrites them.
    coverUrl: text('cover_url'),
    coverUrlExpiresAt: ms('cover_url_expires_at'),
    // Glendy's copy of the cover in the MEDIA bucket. Null until a sync downloads it.
    coverKey: text('cover_key'),
    // Downloading and analysing the post, by the PROCESS Workflow. Null until something asks for it.
    processStatus: text('process_status', { enum: POST_PROCESS_STATUSES }).references(() => postProcessStatus.code),
    // Bumped by each run. The Workflow instance id is `${id}-${attempt}`, so an old instance can't write.
    processAttempt: integer('process_attempt').notNull().default(0),
    // A PostError from src/lib/carousel.ts. Free text, like video_conversion.error_code.
    processErrorCode: text('process_error_code').$type<PostError>(),
    // The provider's message, for support. Never shown as copy.
    processErrorDetail: text('process_error_detail'),
    scrapeRunId: text('scrape_run_id'),
    // Apify's usageTotalUsd for this post's scrapes. Null when no Apify run was needed.
    scrapeCostUsd: real('scrape_cost_usd'),
    processedAt: ms('processed_at'),
    ...timestamps,
  },
  (t) => [
    unique('post_platform_post_unique').on(t.platform, t.platformPostId),
    foreignKey({
      columns: [t.socialAccountId, t.platform],
      foreignColumns: [socialAccount.id, socialAccount.platform],
    }).onDelete('cascade'),
    index('post_account_posted_idx').on(t.socialAccountId, t.postedAt),
    check('post_cover_pair', sql`(${t.coverUrl} IS NULL) = (${t.coverUrlExpiresAt} IS NULL)`),
  ],
)

// Metrics history. captured_at is the sync's start time, so a retried step rewrites its row instead of adding one.
export const postMetricSnapshot = sqliteTable(
  'post_metric_snapshot',
  {
    postId: text('post_id')
      .notNull()
      .references(() => post.id, { onDelete: 'cascade' }),
    capturedAt: ms('captured_at').notNull(),
    viewCount: integer('view_count'),
    likeCount: integer('like_count'),
    commentCount: integer('comment_count'),
    shareCount: integer('share_count'),
    // Instagram insights only.
    saveCount: integer('save_count'),
    reach: integer('reach'),
    // Instagram posts only, whose view, like and comment counts above are totals with Facebook and ads. Rows from before
    // these columns hold Instagram's own counts in both places.
    instagramViewCount: integer('instagram_view_count'),
    instagramLikeCount: integer('instagram_like_count'),
    instagramCommentCount: integer('instagram_comment_count'),
    // Null when the post isn't shared to Facebook.
    facebookViewCount: integer('facebook_view_count'),
  },
  (t) => [primaryKey({ columns: [t.postId, t.capturedAt] })],
)

export const accountMetricSnapshot = sqliteTable(
  'account_metric_snapshot',
  {
    socialAccountId: text('social_account_id')
      .notNull()
      .references(() => socialAccount.id, { onDelete: 'cascade' }),
    capturedAt: ms('captured_at').notNull(),
    followerCount: integer('follower_count'),
    followingCount: integer('following_count'),
    likesCount: integer('likes_count'),
    postCount: integer('post_count'),
  },
  (t) => [primaryKey({ columns: [t.socialAccountId, t.capturedAt] })],
)

// A file a brand uploaded to publish. The bytes live in the MEDIA bucket under mediaKey() in src/server/publish/media.ts.
export const media = sqliteTable(
  'media',
  {
    id: text('id').primaryKey(),
    brandId: text('brand_id')
      .notNull()
      .references(() => brand.id, { onDelete: 'cascade' }),
    uploadedByUserId: text('uploaded_by_user_id')
      .notNull()
      .references(() => user.id),
    kind: text('kind', { enum: MEDIA_KINDS })
      .notNull()
      .references(() => mediaKind.code),
    status: text('status', { enum: MEDIA_STATUSES })
      .notNull()
      .references(() => mediaStatus.code),
    fileName: text('file_name').notNull(),
    contentType: text('content_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    // Read by the browser from the file; the platforms check them again.
    durationMs: integer('duration_ms'),
    width: integer('width'),
    height: integer('height'),
    // The R2 multipart upload while status is 'uploading'; null once complete, and for a video downloaded from a URL.
    uploadId: text('upload_id'),
    ...timestamps,
  },
  (t) => [index('media_brand_idx').on(t.brandId, t.createdAt)],
)

// One Post click: the media, the shared caption, and the accounts it went to, one publish_job each (a Try again adds one).
export const publishPost = sqliteTable(
  'publish_post',
  {
    id: text('id').primaryKey(),
    brandId: text('brand_id')
      .notNull()
      .references(() => brand.id, { onDelete: 'cascade' }),
    source: text('source', { enum: POST_SOURCES })
      .notNull()
      .references(() => postSource.code),
    // The carousel export a `carousel` post posts.
    carouselExportId: text('carousel_export_id').references(() => carouselExport.id, { onDelete: 'set null' }),
    // The shared caption. Each job keeps the caption it posted (an account's own, or this one).
    caption: text('caption').notNull(),
    // UTC ms when a scheduled post should go out; null means post immediately.
    scheduledAt: ms('scheduled_at'),
    createdByUserId: text('created_by_user_id')
      .notNull()
      .references(() => user.id),
    ...timestamps,
  },
  (t) => [
    index('publish_post_brand_time_idx').on(t.brandId, t.createdAt, t.id),
    index('publish_post_scheduled_idx').on(t.scheduledAt),
    index('publish_post_carousel_export_idx').on(t.carouselExportId),
  ],
)

// One attempt to publish an ordered list of media files (publish_job_media) to one account: one file is a post, more
// than one is a carousel. The PUBLISH Workflow moves it through its statuses.
export const publishJob = sqliteTable(
  'publish_job',
  {
    id: text('id').primaryKey(),
    brandId: text('brand_id')
      .notNull()
      .references(() => brand.id, { onDelete: 'cascade' }),
    socialAccountId: text('social_account_id').notNull(),
    platform: text('platform', { enum: PLATFORMS }).notNull(),
    createdByUserId: text('created_by_user_id')
      .notNull()
      .references(() => user.id),
    // What asked for this attempt, for post_publish_finished. Null for a job from before the column.
    actorVia: text('actor_via', { enum: ACTOR_VIAS }).references(() => actorVia.code),
    caption: text('caption').notNull(),
    // The platform's settings, as its publisher's `settings` schema parsed them (src/server/publish/).
    settings: text('settings', { mode: 'json' }).notNull(),
    status: text('status', { enum: PUBLISH_STATUSES })
      .notNull()
      .references(() => publishStatus.code),
    // The platform's handle on the attempt: TikTok publish_id, Instagram container id, Facebook video id.
    remoteId: text('remote_id'),
    platformPostId: text('platform_post_id'),
    permalink: text('permalink'),
    // A PublishError from src/lib/publish.ts. Free text, not a lookup table: the list grows with each platform.
    errorCode: text('error_code').$type<PublishError>(),
    // The platform's own error code or fail reason, for support. Never shown as copy.
    platformError: text('platform_error'),
    // The carousel export whose slides the job posts, or null for files uploaded as they are.
    carouselExportId: text('carousel_export_id').references(() => carouselExport.id, { onDelete: 'set null' }),
    // The export's slides to post, in order (0 is the first), while the job is `preparing`. publish_job_media is what
    // was posted. Deleting the export fails its preparing jobs (trigger in migration 0053), so none waits forever.
    slideOrdinals: text('slide_ordinals', { mode: 'json' }).$type<number[]>(),
    // The post the job belongs to. Nullable only because SQLite can't add a NOT NULL column without a rebuild: every
    // job has one (migration 0056 gave the older jobs theirs).
    postId: text('post_id').references(() => publishPost.id, { onDelete: 'cascade' }),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      columns: [t.socialAccountId, t.platform],
      foreignColumns: [socialAccount.id, socialAccount.platform],
    }).onDelete('cascade'),
    index('publish_job_brand_idx').on(t.brandId, t.createdAt),
    index('publish_job_carousel_export_idx').on(t.carouselExportId),
    index('publish_job_post_idx').on(t.postId, t.createdAt),
    index('publish_job_status_idx').on(t.status, t.postId),
  ],
)

// The files a job posts, in order. Ordinal 0 is the first photo of a carousel.
export const publishJobMedia = sqliteTable(
  'publish_job_media',
  {
    jobId: text('job_id')
      .notNull()
      .references(() => publishJob.id, { onDelete: 'cascade' }),
    ordinal: integer('ordinal').notNull(),
    mediaId: text('media_id')
      .notNull()
      .references(() => media.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.jobId, t.ordinal] })],
)

// A file Glendy downloaded from a post. Hangs off the hub post, so every brand and retry reuses it. A row exists
// only once its bytes are in the MEDIA bucket, at sourceKey() in src/server/carousel/download.ts.
export const postAsset = sqliteTable(
  'post_asset',
  {
    id: text('id').primaryKey(),
    postId: text('post_id')
      .notNull()
      .references(() => post.id, { onDelete: 'cascade' }),
    role: text('role', { enum: ASSET_ROLES })
      .notNull()
      .references(() => assetRole.code),
    // The position in the post: 0 for a single video, the slide index in a carousel.
    ordinal: integer('ordinal').notNull(),
    r2Key: text('r2_key').notNull().unique(),
    contentType: text('content_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    width: integer('width'),
    height: integer('height'),
    durationMs: integer('duration_ms'),
    // A video's frame rate from ffprobe, so a chosen moment snaps to a frame start. Null when ffprobe couldn't tell.
    fps: real('fps'),
    // Where the URL came from: 'apify' or 'graph'. For support.
    source: text('source').notNull(),
    createdAt: timestamps.createdAt,
  },
  (t) => [unique('post_asset_post_role_ordinal_unique').on(t.postId, t.role, t.ordinal)],
)

// A brand's request to turn one post into a carousel. A spoke of post: the CONVERT Workflow waits for the post's
// processing, then checks the post is a video.
export const videoConversion = sqliteTable(
  'video_conversion',
  {
    id: text('id').primaryKey(),
    brandId: text('brand_id')
      .notNull()
      .references(() => brand.id, { onDelete: 'cascade' }),
    postId: text('post_id')
      .notNull()
      .references(() => post.id, { onDelete: 'cascade' }),
    createdByUserId: text('created_by_user_id')
      .notNull()
      .references(() => user.id),
    status: text('status', { enum: CONVERSION_STATUSES })
      .notNull()
      .references(() => conversionStatus.code),
    // Bumped by each retry. The Workflow instance id is `${id}-${attempt}`, so an old instance can't write.
    attempt: integer('attempt').notNull().default(1),
    // A ConversionError from src/lib/carousel.ts. Free text, like publish_job.error_code.
    errorCode: text('error_code').$type<ConversionError>(),
    // The provider's message, for support. Never shown as copy.
    errorDetail: text('error_detail'),
    // Unused: the creator's request to the built-in agent Glendy once had.
    message: text('message'),
    finishedAt: ms('finished_at'),
    ...timestamps,
  },
  (t) => [
    unique('video_conversion_brand_post_unique').on(t.brandId, t.postId),
    index('video_conversion_brand_idx').on(t.brandId, t.createdAt),
  ],
)

export type TranscriptSegment = {
  startMs: number
  endMs: number
  text: string
  words: { startMs: number; endMs: number; word: string }[]
}

// What was said in a video asset, from Workers AI Whisper. One JSON column for the segments: every reader loads the
// whole transcript, and a 10-minute video stays far below D1's row limit.
const transcriptColumns = () => ({
  model: text('model').notNull(),
  language: text('language'),
  // False when Whisper heard no words. Not an error.
  hasSpeech: integer('has_speech', { mode: 'boolean' }).notNull(),
  text: text('text').notNull(),
  // The whole video as one SubRip file, cues numbered across it (src/server/carousel/srt.ts). Empty when silent.
  srt: text('srt').notNull().default(''),
  segments: text('segments', { mode: 'json' }).$type<TranscriptSegment[]>().notNull(),
  createdAt: timestamps.createdAt,
})

export const videoTranscript = sqliteTable('video_transcript', {
  assetId: text('asset_id')
    .primaryKey()
    .references(() => postAsset.id, { onDelete: 'cascade' }),
  ...transcriptColumns(),
})

// One storyboard image: up to `columns × rows` frames, one every `interval_ms` from `start_ms`, row by row.
// Frame i is at start_ms + i × interval_ms in cell (i mod columns, i div columns), so frames need no rows.
const storyboardColumns = () => ({
  sheet: integer('sheet').notNull(),
  r2Key: text('r2_key').notNull().unique(),
  startMs: integer('start_ms').notNull(),
  intervalMs: integer('interval_ms').notNull(),
  columns: integer('columns').notNull(),
  rows: integer('rows').notNull(),
  frameCount: integer('frame_count').notNull(),
  tileWidth: integer('tile_width').notNull(),
  tileHeight: integer('tile_height').notNull(),
  createdAt: timestamps.createdAt,
})

export const storyboardSheet = sqliteTable(
  'storyboard_sheet',
  {
    assetId: text('asset_id')
      .notNull()
      .references(() => postAsset.id, { onDelete: 'cascade' }),
    ...storyboardColumns(),
  },
  (t) => [primaryKey({ columns: [t.assetId, t.sheet] })],
)

// A carousel made from a conversion: one JSON document, edited by op batches (docs/design/carousel-editor.md, "Data model").
export const carousel = sqliteTable(
  'carousel',
  {
    id: text('id').primaryKey(),
    conversionId: text('conversion_id')
      .notNull()
      .references(() => videoConversion.id, { onDelete: 'cascade' }),
    // Copied from the conversion so lists and ownership checks need no join.
    brandId: text('brand_id')
      .notNull()
      .references(() => brand.id, { onDelete: 'cascade' }),
    createdByUserId: text('created_by_user_id')
      .notNull()
      .references(() => user.id),
    status: text('status', { enum: CAROUSEL_STATUSES })
      .notNull()
      .references(() => carouselStatus.code),
    // These three are of the built-in agent Glendy once had: how its first draft went.
    attempt: integer('attempt').notNull().default(1),
    errorCode: text('error_code').$type<CarouselError>(),
    errorDetail: text('error_detail'),
    // A copy of doc.title, written in the same statement, for lists.
    title: text('title').notNull().default(''),
    // The optimistic lock: every write is `WHERE revision = ?` and adds carousel_revision row revision + 1.
    revision: integer('revision').notNull().default(0),
    doc: text('doc', { mode: 'json' }).$type<CarouselDoc>(),
    // Unused: the model that wrote the draft.
    model: text('model'),
    // What a draft the built-in agent never finished had come to. Opening the carousel saves it as the document.
    progress: text('progress', { mode: 'json' }).$type<CarouselProgress>(),
    // The local calendar day ("2027-01-19") the creator means to post it. Reads hide it once the carousel has a post.
    plannedDay: text('planned_day'),
    // The video project whose thumbnails and cover photos these slides are. Lists of carousels leave such a board out.
    videoId: text('video_id').references((): AnySQLiteColumn => video.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [
    index('carousel_video_idx').on(t.videoId, t.createdAt),
    index('carousel_conversion_idx').on(t.conversionId, t.createdAt),
    index('carousel_brand_idx').on(t.brandId, t.updatedAt),
    index('carousel_planned_idx').on(t.brandId, t.plannedDay),
  ],
)

// The edit log: one row per applied batch. It explains how the document changed; it does not rebuild old documents.
export const carouselRevision = sqliteTable(
  'carousel_revision',
  {
    carouselId: text('carousel_id')
      .notNull()
      .references(() => carousel.id, { onDelete: 'cascade' }),
    revision: integer('revision').notNull(),
    // The client's uuid. Unique per carousel, so a retried batch applies once.
    batchId: text('batch_id').notNull(),
    actorVia: text('actor_via', { enum: ACTOR_VIAS })
      .notNull()
      .references(() => actorVia.code),
    actorUserId: text('actor_user_id')
      .notNull()
      .references(() => user.id),
    // The agent run or MCP session, later.
    runId: text('run_id'),
    ops: text('ops', { mode: 'json' }).$type<Op[]>().notNull(),
    inverse: text('inverse', { mode: 'json' }).$type<Op[]>().notNull(),
    // The revision this one undoes.
    undoes: integer('undoes'),
    createdAt: timestamps.createdAt,
  },
  (t) => [primaryKey({ columns: [t.carouselId, t.revision] }), unique('carousel_revision_batch_unique').on(t.carouselId, t.batchId)],
)

// A conversation with the built-in agent Glendy once had about one carousel. Nothing writes these now; captions and the
// showcase still read them.
export const carouselConversation = sqliteTable(
  'carousel_conversation',
  {
    id: text('id').primaryKey(),
    carouselId: text('carousel_id')
      .notNull()
      .references(() => carousel.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    createdByUserId: text('created_by_user_id')
      .notNull()
      .references(() => user.id),
    // Unused: the reply that was streaming.
    live: text('live', { mode: 'json' }),
    ...timestamps,
  },
  (t) => [index('carousel_conversation_carousel_idx').on(t.carouselId, t.createdAt)],
)

// One message of a conversation, in order by seq: the model's message shape, with images kept in R2 and named by key.
export const carouselMessage = sqliteTable(
  'carousel_message',
  {
    id: text('id').primaryKey(),
    conversationId: text('conversation_id')
      .notNull()
      .references(() => carouselConversation.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    role: text('role', { enum: MESSAGE_ROLES })
      .notNull()
      .references(() => messageRole.code),
    content: text('content', { mode: 'json' }).$type<StoredModelMessage[]>().notNull(),
    createdAt: timestamps.createdAt,
  },
  (t) => [unique('carousel_message_seq_unique').on(t.conversationId, t.seq)],
)

// A comment pinned to one slide of a carousel, outside its document. Its words are the messages of its thread.
export const carouselComment = sqliteTable(
  'carousel_comment',
  {
    // The client's uuid, so a retried add makes one comment.
    id: text('id').primaryKey(),
    carouselId: text('carousel_id')
      .notNull()
      .references(() => carousel.id, { onDelete: 'cascade' }),
    // A slide or a board frame of the document, which may be deleted since: undo brings both back. Null for a comment on
    // the board as a whole, which points at nothing.
    slideId: text('slide_id'),
    // Fractions of the slide's width and height.
    x: real('x'),
    y: real('y'),
    layerId: text('layer_id'),
    resolvedAt: ms('resolved_at'),
    ...timestamps,
  },
  (t) => [
    index('carousel_comment_carousel_idx').on(t.carouselId, t.createdAt),
    check(
      'carousel_comment_position',
      sql`CASE WHEN ${t.slideId} IS NULL THEN coalesce(${t.x}, ${t.y}, ${t.layerId}) IS NULL ELSE ${t.x} IS NOT NULL AND ${t.y} IS NOT NULL AND ${t.x} BETWEEN 0 AND 1 AND ${t.y} BETWEEN 0 AND 1 END`,
    ),
  ],
)

// One message of a comment's thread. The first has the comment's id.
export const carouselCommentMessage = sqliteTable(
  'carousel_comment_message',
  {
    id: text('id').primaryKey(),
    commentId: text('comment_id')
      .notNull()
      .references(() => carouselComment.id, { onDelete: 'cascade' }),
    body: text('body').notNull(),
    actorVia: text('actor_via', { enum: ACTOR_VIAS })
      .notNull()
      .references(() => actorVia.code),
    actorUserId: text('actor_user_id')
      .notNull()
      .references(() => user.id),
    // The AI app that wrote it, by the name it gave when it connected.
    clientName: text('client_name'),
    ...timestamps,
  },
  (t) => [index('carousel_comment_message_comment_idx').on(t.commentId, t.createdAt)],
)

// The uploads on a comment's message, in the order they were attached.
export const carouselCommentAttachment = sqliteTable(
  'carousel_comment_attachment',
  {
    messageId: text('message_id')
      .notNull()
      .references(() => carouselCommentMessage.id, { onDelete: 'cascade' }),
    assetId: text('asset_id')
      .notNull()
      .references(() => brandAsset.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
  },
  (t) => [primaryKey({ columns: [t.messageId, t.assetId] }), index('carousel_comment_attachment_asset_idx').on(t.assetId)],
)

// A slide photo: a frame cut from the video, an edit of another photo, or a copy of a photo from the brand's Uploads.
// Belongs to the conversion, so every carousel of it, duplicates and undos included, shares one image per moment and
// one copy per upload. A copy outlives its upload, so deleting the upload never breaks a slide.
export const carouselPhoto = sqliteTable(
  'carousel_photo',
  {
    id: text('id').primaryKey(),
    conversionId: text('conversion_id')
      .notNull()
      .references(() => videoConversion.id, { onDelete: 'cascade' }),
    brandId: text('brand_id')
      .notNull()
      .references(() => brand.id, { onDelete: 'cascade' }),
    origin: text('origin', { enum: PHOTO_ORIGINS })
      .notNull()
      .references(() => photoOrigin.code),
    // The video moment. An edit copies its source's.
    timeMs: integer('time_ms'),
    fromPhotoId: text('from_photo_id'),
    edit: text('edit', { enum: PHOTO_EDITS }),
    // The upload a library copy came from.
    assetId: text('asset_id').references(() => brandAsset.id, { onDelete: 'set null' }),
    r2Key: text('r2_key').notNull().unique(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    createdAt: timestamps.createdAt,
  },
  // A moment is cut once, and an upload copied once.
  (t) => [
    uniqueIndex('carousel_photo_frame_unique').on(t.conversionId, t.timeMs).where(sql`${t.origin} = 'frame'`),
    uniqueIndex('carousel_photo_library_unique').on(t.conversionId, t.assetId).where(sql`${t.origin} = 'library'`),
    // A photo another conversion's carousel brought in with an imported frame (import-frames.ts), copied once.
    uniqueIndex('carousel_photo_import_unique').on(t.conversionId, t.fromPhotoId).where(sql`${t.origin} = 'import'`),
    // Finds the carousels that use an upload (library/assets.ts usesPhoto) without scanning every photo.
    index('carousel_photo_asset_idx').on(t.assetId),
  ],
)

// A picture in a brand's media library, at `brands/${brandId}/library/${id}` in R2. Deleting one deletes its row.
export const brandAsset = sqliteTable(
  'brand_asset',
  {
    id: text('id').primaryKey(),
    brandId: text('brand_id')
      .notNull()
      .references(() => brand.id, { onDelete: 'cascade' }),
    uploadedByUserId: text('uploaded_by_user_id')
      .notNull()
      .references(() => user.id),
    kind: text('kind', { enum: BRAND_ASSET_KINDS })
      .notNull()
      .references(() => brandAssetKind.code),
    origin: text('origin', { enum: BRAND_ASSET_ORIGINS })
      .notNull()
      .references(() => brandAssetOrigin.code),
    status: text('status', { enum: BRAND_ASSET_STATUSES })
      .notNull()
      .references(() => brandAssetStatus.code),
    fileName: text('file_name').notNull(),
    contentType: text('content_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    r2Key: text('r2_key').notNull().unique(),
    thumbnailR2Key: text('thumbnail_r2_key').unique(),
    width: integer('width'),
    height: integer('height'),
    durationMs: integer('duration_ms'),
    fps: real('fps'),
    uploadId: text('upload_id'),
    errorCode: text('error_code'),
    // The name shown for the asset. Null shows its file name; `nameSource` says who set it, and Glendy never renames
    // one the creator named.
    name: text('name'),
    nameSource: text('name_source', { enum: ASSET_NAME_SOURCES }).references(() => assetNameSource.code),
    ...timestamps,
  },
  (t) => [
    index('brand_asset_library_idx').on(t.brandId, t.createdAt),
    index('brand_asset_kind_idx').on(t.brandId, t.kind, t.createdAt),
  ],
)

// What Glendy saw in a library asset, for its name and for search: one row per asset, written by the ASSET_ANALYZE
// Workflow (instance `${assetId}-${attempt}`). The asset is usable whatever this says. Search embeds the asset's name and
// these fields into the Vectorize index, in the brand's namespace, under the asset's id.
export const brandAssetAnalysis = sqliteTable('brand_asset_analysis', {
  assetId: text('asset_id')
    .primaryKey()
    .references(() => brandAsset.id, { onDelete: 'cascade' }),
  status: text('status', { enum: ASSET_ANALYSIS_STATUSES })
    .notNull()
    .references(() => assetAnalysisStatus.code),
  attempt: integer('attempt').notNull().default(1),
  errorCode: text('error_code'),
  // The vision model that wrote the fields below.
  model: text('model'),
  title: text('title'),
  description: text('description'),
  tags: text('tags', { mode: 'json' }).$type<string[]>(),
  colors: text('colors', { mode: 'json' }).$type<string[]>(),
  visibleText: text('visible_text'),
  nameWasDescriptive: integer('name_was_descriptive', { mode: 'boolean' }),
  // The model that embedded the asset, so a new one can find what to embed again.
  embeddingModel: text('embedding_model'),
  indexedAt: ms('indexed_at'),
  ...timestamps,
})

// What is said in a library video, and its storyboard, as video_transcript and storyboard_sheet hold them for a post's.
export const brandAssetTranscript = sqliteTable('brand_asset_transcript', {
  assetId: text('asset_id')
    .primaryKey()
    .references(() => brandAsset.id, { onDelete: 'cascade' }),
  ...transcriptColumns(),
})

export const brandAssetStoryboard = sqliteTable(
  'brand_asset_storyboard',
  {
    assetId: text('asset_id')
      .notNull()
      .references(() => brandAsset.id, { onDelete: 'cascade' }),
    ...storyboardColumns(),
  },
  (t) => [primaryKey({ columns: [t.assetId, t.sheet] })],
)

// A background edit of one slide's photo, such as Remove captions. The PHOTO_EDIT Workflow instance id is `${id}-${attempt}`.
export const photoEdit = sqliteTable(
  'photo_edit',
  {
    id: text('id').primaryKey(),
    carouselId: text('carousel_id')
      .notNull()
      .references(() => carousel.id, { onDelete: 'cascade' }),
    slideId: text('slide_id').notNull(),
    // The photo layer the edit is for. Its result goes in that layer.
    layerId: text('layer_id').notNull(),
    sourcePhotoId: text('source_photo_id')
      .notNull()
      .references(() => carouselPhoto.id, { onDelete: 'cascade' }),
    edit: text('edit', { enum: PHOTO_EDITS }).notNull(),
    status: text('status', { enum: PHOTO_EDIT_STATUSES })
      .notNull()
      .references(() => photoEditStatus.code),
    resultPhotoId: text('result_photo_id').references(() => carouselPhoto.id, { onDelete: 'cascade' }),
    // Whether the result was put in the layer. False when the layer moved on to another photo meanwhile.
    applied: integer('applied', { mode: 'boolean' }).notNull().default(false),
    errorCode: text('error_code').$type<PhotoEditError>(),
    model: text('model'),
    attempt: integer('attempt').notNull().default(1),
    createdAt: timestamps.createdAt,
    finishedAt: ms('finished_at'),
  },
  // One working edit per photo layer at a time.
  (t) => [uniqueIndex('photo_edit_working_unique').on(t.carouselId, t.layerId).where(sql`${t.status} = 'working'`)],
)

// Unused: what the creator asked the built-in agent in the editor's chat.
export const carouselAsk = sqliteTable(
  'carousel_ask',
  {
    id: text('id').primaryKey(),
    carouselId: text('carousel_id')
      .notNull()
      .references(() => carousel.id, { onDelete: 'cascade' }),
    requestKey: text('request_key').notNull(),
    text: text('text').notNull(),
    status: text('status', { enum: TAKE_REQUEST_STATUSES })
      .notNull()
      .references(() => takeRequestStatus.code),
    plan: text('plan', { mode: 'json' }).$type<{ reply: string; slides: { slideId: string; takes: { name: string; direction: string }[] }[] }>(),
    errorCode: text('error_code'),
    model: text('model'),
    createdByUserId: text('created_by_user_id')
      .notNull()
      .references(() => user.id),
    ...timestamps,
  },
  (t) => [unique('carousel_ask_key_unique').on(t.carouselId, t.requestKey), index('carousel_ask_carousel_idx').on(t.carouselId, t.createdAt)],
)

// Unused: what the built-in agent asked the creator, and the answers.
export const carouselQuestion = sqliteTable(
  'carousel_question',
  {
    id: text('id').primaryKey(),
    carouselId: text('carousel_id')
      .notNull()
      .references(() => carousel.id, { onDelete: 'cascade' }),
    conversationId: text('conversation_id').notNull(),
    seq: integer('seq').notNull(),
    toolCallId: text('tool_call_id').notNull(),
    // The editor ask that asked, or null for the draft, with the draft's attempt.
    askId: text('ask_id'),
    attempt: integer('attempt'),
    intro: text('intro').notNull(),
    questions: text('questions', { mode: 'json' }).notNull(),
    status: text('status', { enum: QUESTION_STATUSES })
      .notNull()
      .references(() => questionStatus.code),
    answers: text('answers', { mode: 'json' }),
    reply: text('reply'),
    ...timestamps,
  },
  (t) => [index('carousel_question_carousel_idx').on(t.carouselId, t.createdAt)],
)

// Unused: what the creator asked the built-in agent about one slide.
export const takeRequest = sqliteTable(
  'take_request',
  {
    id: text('id').primaryKey(),
    carouselId: text('carousel_id')
      .notNull()
      .references(() => carousel.id, { onDelete: 'cascade' }),
    slideId: text('slide_id').notNull(),
    // The ask from the editor's chat this request is one slide of; null for an ask made in the slide's room.
    askId: text('ask_id'),
    requestKey: text('request_key').notNull(),
    text: text('text').notNull(),
    parentTakeIds: text('parent_take_ids', { mode: 'json' }).$type<string[]>().notNull(),
    status: text('status', { enum: TAKE_REQUEST_STATUSES })
      .notNull()
      .references(() => takeRequestStatus.code),
    plan: text('plan', { mode: 'json' }).$type<{ reply: string; groups: { parentId: string; takes: { name: string; direction: string }[] }[] }>(),
    errorCode: text('error_code'),
    model: text('model'),
    createdByUserId: text('created_by_user_id')
      .notNull()
      .references(() => user.id),
    ...timestamps,
  },
  (t) => [unique('take_request_key_unique').on(t.carouselId, t.requestKey), index('take_request_carousel_idx').on(t.carouselId, t.createdAt)],
)

// Unused: the designs of a slide the built-in agent wrote.
export const slideTake = sqliteTable(
  'slide_take',
  {
    id: text('id').primaryKey(),
    carouselId: text('carousel_id')
      .notNull()
      .references(() => carousel.id, { onDelete: 'cascade' }),
    slideId: text('slide_id').notNull(),
    requestId: text('request_id').references(() => takeRequest.id, { onDelete: 'cascade' }),
    parentTakeId: text('parent_take_id'),
    // Its place among the takes of its parent in its request, from 0.
    ordinal: integer('ordinal').notNull(),
    origin: text('origin', { enum: TAKE_ORIGINS })
      .notNull()
      .references(() => takeOrigin.code),
    name: text('name').notNull(),
    // The brief the writer follows.
    direction: text('direction'),
    status: text('status', { enum: TAKE_STATUSES })
      .notNull()
      .references(() => takeStatus.code),
    attempt: integer('attempt').notNull().default(1),
    slide: text('slide', { mode: 'json' }).$type<Slide>(),
    // The layers written so far while the model streams the slide; cleared in the write that saves the slide.
    preview: text('preview', { mode: 'json' }).$type<Slide>(),
    // slideHash of the slide: what "in use" and "already saved" compare.
    contentHash: text('content_hash'),
    errorCode: text('error_code'),
    model: text('model'),
    ...timestamps,
  },
  (t) => [
    index('slide_take_slide_idx').on(t.carouselId, t.slideId, t.createdAt),
    index('slide_take_request_idx').on(t.requestId),
    check('slide_take_original', sql`(${t.origin} = 'original') = (${t.requestId} IS NULL) AND (${t.requestId} IS NULL) = (${t.parentTakeId} IS NULL)`),
    check('slide_take_ready', sql`${t.status} <> 'ready' OR (${t.slide} IS NOT NULL AND ${t.contentHash} IS NOT NULL)`),
  ],
)

// One export per revision: the rendered JPEGs and the zip that downloads them.
export const carouselExport = sqliteTable(
  'carousel_export',
  {
    id: text('id').primaryKey(),
    carouselId: text('carousel_id')
      .notNull()
      .references(() => carousel.id, { onDelete: 'cascade' }),
    revision: integer('revision').notNull(),
    aspect: text('aspect').$type<Aspect>().notNull(),
    status: text('status', { enum: CAROUSEL_EXPORT_STATUSES })
      .notNull()
      .references(() => carouselExportStatus.code),
    errorCode: text('error_code').$type<ExportError>(),
    zipR2Key: text('zip_r2_key'),
    createdAt: timestamps.createdAt,
    finishedAt: ms('finished_at'),
  },
  (t) => [unique('carousel_export_revision_unique').on(t.carouselId, t.revision)],
)

export const carouselExportImage = sqliteTable(
  'carousel_export_image',
  {
    exportId: text('export_id')
      .notNull()
      .references(() => carouselExport.id, { onDelete: 'cascade' }),
    ordinal: integer('ordinal').notNull(),
    r2Key: text('r2_key').notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
  },
  (t) => [primaryKey({ columns: [t.exportId, t.ordinal] })],
)

export const carouselStyle = sqliteTable(
  'carousel_style',
  {
    id: text('id').primaryKey(),
    brandId: text('brand_id')
      .notNull()
      .references(() => brand.id, { onDelete: 'cascade' }),
    createdByUserId: text('created_by_user_id')
      .notNull()
      .references(() => user.id),
    title: text('title').notNull(),
    instructions: text('instructions').notNull().default(''),
    /** The starter (`STARTER_STYLES` slug) this style was added from, so a brand can add back the ones it deleted. */
    starterSlug: text('starter_slug'),
    ...timestamps,
  },
  (t) => [
    index('carousel_style_brand_idx').on(t.brandId, t.updatedAt),
    uniqueIndex('carousel_style_brand_starter_unique').on(t.brandId, t.starterSlug),
    check('carousel_style_title_length', sql`length(trim(${t.title})) BETWEEN 1 AND 60`),
    check('carousel_style_instructions_length', sql`length(${t.instructions}) <= 4000`),
  ],
)

export const carouselStyleImage = sqliteTable(
  'carousel_style_image',
  {
    id: text('id').primaryKey(),
    styleId: text('style_id')
      .notNull()
      .references(() => carouselStyle.id, { onDelete: 'cascade' }),
    ordinal: integer('ordinal').notNull(),
    r2Key: text('r2_key').notNull().unique(),
    fileName: text('file_name').notNull(),
    contentType: text('content_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    createdAt: timestamps.createdAt,
  },
  (t) => [
    index('carousel_style_image_style_idx').on(t.styleId, t.ordinal),
    check('carousel_style_image_type', sql`${t.contentType} IN ('image/jpeg', 'image/png', 'image/webp')`),
    check('carousel_style_image_size', sql`${t.sizeBytes} BETWEEN 1 AND 10485760`),
  ],
)

// A spoke of post: a carousel a creator linked to a style as inspiration. No status of its own: the post's processing
// and media type say whether it is ready, failed or not a carousel.
export const carouselStylePost = sqliteTable(
  'carousel_style_post',
  {
    styleId: text('style_id')
      .notNull()
      .references(() => carouselStyle.id, { onDelete: 'cascade' }),
    postId: text('post_id')
      .notNull()
      .references(() => post.id, { onDelete: 'cascade' }),
    addedByUserId: text('added_by_user_id')
      .notNull()
      .references(() => user.id),
    createdAt: timestamps.createdAt,
  },
  (t) => [primaryKey({ columns: [t.styleId, t.postId] })],
)

// A carousel made in Glendy, saved into a style. It names the carousel, not an export or a revision: the style shows the
// carousel's newest ready export, and its state is derived from the newest export (src/server/styles/made-carousel-view.ts).
// `slideOrdinals` are the picked slides (0-based, sorted); null is every slide.
export const carouselStyleCarousel = sqliteTable(
  'carousel_style_carousel',
  {
    styleId: text('style_id')
      .notNull()
      .references(() => carouselStyle.id, { onDelete: 'cascade' }),
    carouselId: text('carousel_id')
      .notNull()
      .references(() => carousel.id, { onDelete: 'cascade' }),
    slideOrdinals: text('slide_ordinals', { mode: 'json' }).$type<number[]>(),
    addedByUserId: text('added_by_user_id')
      .notNull()
      .references(() => user.id),
    createdAt: timestamps.createdAt,
  },
  (t) => [primaryKey({ columns: [t.styleId, t.carouselId] }), index('carousel_style_carousel_carousel_idx').on(t.carouselId)],
)

// A brand's rule for answering comments on one Instagram connection: on every post, or on one (by its Instagram media id,
// as the comment webhook names it). Only `status` is the person's switch; whether it can run (the flag, the connection,
// its grant) is derived at each read and send, so a reconnect resumes it (src/server/replies/rules.ts).
export const replyRule = sqliteTable(
  'reply_rule',
  {
    id: text('id').primaryKey(),
    brandId: text('brand_id')
      .notNull()
      .references(() => brand.id, { onDelete: 'cascade' }),
    connectionId: text('connection_id')
      .notNull()
      .references(() => socialConnection.id, { onDelete: 'cascade' }),
    target: text('target', { enum: REPLY_TARGETS })
      .notNull()
      .references(() => replyTarget.code),
    mediaId: text('media_id'),
    trigger: text('trigger', { enum: REPLY_TRIGGERS })
      .notNull()
      .references(() => replyTrigger.code),
    // Normalized at save (savedKeywords). Empty for any_comment.
    keywords: text('keywords', { mode: 'json' }).$type<string[]>().notNull().default(sql`'[]'`),
    // A comment holding one of these gets nothing from this rule. Normalized like keywords.
    excludeKeywords: text('exclude_keywords', { mode: 'json' }).$type<string[]>().notNull().default(sql`'[]'`),
    // Each comment gets one of them, picked from its id.
    publicReplies: text('public_replies', { mode: 'json' }).$type<string[]>().notNull().default(sql`'[]'`),
    // The private message, at most 900 characters with its link. Null: no message.
    dmText: text('dm_text'),
    // An https link sent on its own line after dm_text.
    linkUrl: text('link_url'),
    dmMode: text('dm_mode', { enum: REPLY_DM_MODES })
      .notNull()
      .default('text')
      .references(() => replyDmMode.code),
    // Ask first (dm_mode 'button'): the first message's button, then the message that brings link_url after the tap,
    // with its own button. Null otherwise.
    dmButtonLabel: text('dm_button_label'),
    linkDmText: text('link_dm_text'),
    linkButtonLabel: text('link_button_label'),
    // The creator's choice to sign what glendy sends with "sent with glendy.ai". Sends add it anyway while the brand
    // has no auto-reply add-on (canRemoveReplyWatermark).
    watermark: integer('watermark', { mode: 'boolean' }).notNull().default(true),
    status: text('status', { enum: REPLY_RULE_STATUSES })
      .notNull()
      .references(() => replyRuleStatus.code),
    createdByUserId: text('created_by_user_id')
      .notNull()
      .references(() => user.id),
    ...timestamps,
  },
  (t) => [
    check('reply_rule_target_media', sql`(${t.target} = 'post') = (${t.mediaId} IS NOT NULL)`),
    // Per connection: one Any comment rule for all posts, one per post and one waiting for the next post (a second could never fire). Keyword rules are
    // many; rules.ts keeps their keywords apart.
    uniqueIndex('reply_rule_any_comment_unique').on(t.connectionId).where(sql`${t.target} = 'all_posts' AND ${t.trigger} = 'any_comment'`),
    uniqueIndex('reply_rule_post_unique').on(t.connectionId, t.mediaId).where(sql`${t.target} = 'post' AND ${t.trigger} = 'any_comment'`),
    uniqueIndex('reply_rule_next_post_unique').on(t.connectionId).where(sql`${t.target} = 'next_post' AND ${t.trigger} = 'any_comment'`),
    index('reply_rule_brand_idx').on(t.brandId, t.createdAt),
  ],
)

// One matched comment and what glendy sent for it. A comment that matches no rule stores nothing. The row is the claim:
// its unique indexes make a replayed webhook, or a person's second comment on a post for the same rule, send nothing.
// The REPLY Workflow instance id is the row id. Comment text and usernames are never logged and are pruned at 30 days.
export const replyEvent = sqliteTable(
  'reply_event',
  {
    id: text('id').primaryKey(),
    brandId: text('brand_id')
      .notNull()
      .references(() => brand.id, { onDelete: 'cascade' }),
    connectionId: text('connection_id')
      .notNull()
      .references(() => socialConnection.id, { onDelete: 'cascade' }),
    ruleId: text('rule_id')
      .notNull()
      .references(() => replyRule.id, { onDelete: 'cascade' }),
    commentId: text('comment_id').notNull(),
    mediaId: text('media_id').notNull(),
    // The comment's from.id, an Instagram-scoped id. Used only for comment-side rules.
    commenterId: text('commenter_id').notNull(),
    commenterUsername: text('commenter_username'),
    // At most 300 characters.
    commentText: text('comment_text').notNull(),
    receivedAt: ms('received_at').notNull(),
    replyState: text('reply_state', { enum: REPLY_SEND_STATES })
      .notNull()
      .references(() => replySendState.code),
    // Our public reply's comment id, so its own webhook is never answered.
    replyCommentId: text('reply_comment_id'),
    failureCode: text('failure_code').$type<ReplyFailure>(),
    // The private message. Null when the rule had none when the comment came in.
    dmState: text('dm_state', { enum: REPLY_SEND_STATES }).references(() => replySendState.code),
    dmMessageId: text('dm_message_id'),
    // The id Instagram gave the person in the message thread: not necessarily the comment's from.id.
    dmRecipientId: text('dm_recipient_id'),
    dmFailureCode: text('dm_failure_code').$type<ReplyFailure>(),
    // Unused since the queue; a Worker from before it still writes it during a deploy.
    waitUntil: ms('wait_until'),
    // Until then a send that Instagram kept refusing, or whose attempt broke, is out of its queue, so the ones behind it go.
    // While a send is `calling`: when it was claimed, which tells one attempt from the next.
    replyWaitUntil: ms('reply_wait_until'),
    dmWaitUntil: ms('dm_wait_until'),
    linkWaitUntil: ms('link_wait_until'),
    // Ask first: when the person tapped the button, and the id that tap came from, which the link goes to. link_state is
    // `none` once the button message is sent, `skipped` when it went out as text instead (link_failure_code
    // 'sent_as_text'), and null for a rule without Ask first.
    tappedAt: ms('tapped_at'),
    postbackSenderId: text('postback_sender_id'),
    linkState: text('link_state', { enum: REPLY_SEND_STATES }).references(() => replySendState.code),
    linkMessageId: text('link_message_id'),
    linkFailureCode: text('link_failure_code').$type<ReplyFailure>(),
    ...timestamps,
  },
  (t) => [
    unique('reply_event_comment_unique').on(t.connectionId, t.commentId),
    unique('reply_event_person_rule_unique').on(t.connectionId, t.mediaId, t.commenterId, t.ruleId),
    index('reply_event_brand_time_idx').on(t.brandId, t.receivedAt),
    index('reply_event_reply_state_idx').on(t.replyState, t.updatedAt),
    index('reply_event_reply_comment_idx').on(t.connectionId, t.replyCommentId),
    index('reply_event_dm_state_idx').on(t.dmState, t.updatedAt),
    index('reply_event_link_state_idx').on(t.linkState, t.updatedAt),
    // The message and link queues, oldest first (src/server/replies/limits.ts).
    index('reply_event_dm_queue_idx').on(t.connectionId, t.dmState, t.receivedAt),
    index('reply_event_link_queue_idx').on(t.connectionId, t.linkState, t.tappedAt),
    index('reply_event_received_idx').on(t.receivedAt),
  ],
)

// Comments a since-deleted rule answered, ids only, so a comment Instagram delivers again is never answered twice and Any
// comment stays quiet for a person already answered on the post. Pruned like reply_event.
export const replyAnswered = sqliteTable(
  'reply_answered',
  {
    connectionId: text('connection_id')
      .notNull()
      .references(() => socialConnection.id, { onDelete: 'cascade' }),
    commentId: text('comment_id').notNull(),
    mediaId: text('media_id').notNull(),
    commenterId: text('commenter_id').notNull(),
    receivedAt: ms('received_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.connectionId, t.commentId] }),
    index('reply_answered_person_idx').on(t.connectionId, t.mediaId, t.commenterId),
    index('reply_answered_received_idx').on(t.receivedAt),
  ],
)

// Sends per Instagram account in short windows, counted before each send (src/server/replies/limits.ts). Old ones are pruned.
export const replyRate = sqliteTable(
  'reply_rate',
  {
    // The lane's key, as in reply_lane.
    key: text('key').notNull(),
    windowStart: ms('window_start').notNull(),
    count: integer('count').notNull(),
  },
  (t) => [primaryKey({ columns: [t.key, t.windowStart] })],
)

// One kind of send on one Instagram account, once it hit a limit (src/server/replies/limits.ts).
export const replyLane = sqliteTable('reply_lane', {
  // "public:{ig-id}", "private:{ig-id}" or "link:{ig-id}".
  key: text('key').primaryKey(),
  // Nothing goes out before this. It also names the queue run that sends what waits.
  retryAt: ms('retry_at').notNull(),
  // Refusals in a row by Instagram's rate limit, for the backoff.
  refusals: integer('refusals').notNull().default(0),
})

// The Stripe customer of one brand: its card, invoices and Customer Portal. Shared by the brand's owners and admins.
export const brandBillingCustomer = sqliteTable('brand_billing_customer', {
  brandId: text('brand_id')
    .primaryKey()
    .references(() => brand.id, { onDelete: 'cascade' }),
  stripeCustomerId: text('stripe_customer_id').notNull().unique(),
  ...timestamps,
})

// The Stripe customer a user paid with before customers were per brand (migration 0100). Nothing new is written here.
export const billingCustomer = sqliteTable('billing_customer', {
  userId: text('user_id')
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  stripeCustomerId: text('stripe_customer_id').notNull().unique(),
  cardBrand: text('card_brand'),
  cardLast4: text('card_last4'),
  cardExpMonth: integer('card_exp_month'),
  cardExpYear: integer('card_exp_year'),
  ...timestamps,
})

// Remote MCP OAuth 2.1 clients, single-use authorization codes, and active grants (src/server/mcp/oauth.ts).
// Codes, access tokens, and refresh tokens are stored only as SHA-256 hex digests.
export const mcpOauthClient = sqliteTable('mcp_oauth_client', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  redirectUris: text('redirect_uris', { mode: 'json' }).$type<string[]>().notNull(),
  createdAt: timestamps.createdAt,
})

export const mcpOauthCode = sqliteTable(
  'mcp_oauth_code',
  {
    codeHash: text('code_hash').primaryKey(),
    clientId: text('client_id')
      .notNull()
      .references(() => mcpOauthClient.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    redirectUri: text('redirect_uri').notNull(),
    codeChallenge: text('code_challenge').notNull(),
    scope: text('scope').notNull(),
    resource: text('resource').notNull(),
    expiresAt: ms('expires_at').notNull(),
    createdAt: timestamps.createdAt,
  },
  (t) => [index('mcp_oauth_code_expires_idx').on(t.expiresAt)],
)

export const mcpOauthGrant = sqliteTable(
  'mcp_oauth_grant',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    clientId: text('client_id')
      .notNull()
      .references(() => mcpOauthClient.id, { onDelete: 'cascade' }),
    redirectHost: text('redirect_host').notNull(),
    scope: text('scope').notNull(),
    resource: text('resource').notNull(),
    accessTokenHash: text('access_token_hash').notNull().unique(),
    accessExpiresAt: ms('access_expires_at').notNull(),
    refreshTokenHash: text('refresh_token_hash').notNull().unique(),
    previousRefreshHash: text('previous_refresh_hash'),
    refreshExpiresAt: ms('refresh_expires_at').notNull(),
    lastUsedAt: ms('last_used_at'),
    revokedAt: ms('revoked_at'),
    clientInfo: text('client_info', { mode: 'json' }).$type<McpClientInfo>(),
    /** When the agent first proved it can call our tools, with `verify_connection`. Null after only a sign-in. */
    verifiedAt: ms('verified_at'),
    /** The brand this agent works in when a call names none. Null means the user's first brand. */
    activeBrandId: text('active_brand_id').references(() => brand.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [
    index('mcp_oauth_grant_user_idx').on(t.userId, t.createdAt),
    index('mcp_oauth_grant_prev_rt_idx').on(t.previousRefreshHash),
  ],
)

// One row per Stripe subscription, so a brand keeps its history. Checkout refuses a second live one per brand.
// Statuses reuse Stripe's set in byom_subscription_status. No FK on brand_id so payment records survive brand deletion.
export const agentCallSubscription = sqliteTable(
  'agent_call_subscription',
  {
    stripeSubscriptionId: text('stripe_subscription_id').primaryKey(),
    brandId: text('brand_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    stripeCustomerId: text('stripe_customer_id').notNull(),
    stripeCheckoutSessionId: text('stripe_checkout_session_id').unique(),
    status: text('status', { enum: SUBSCRIPTION_STATUSES })
      .notNull()
      .references(() => byomSubscriptionStatus.code),
    quantity: integer('quantity').notNull().default(1),
    autoReplyAddon: integer('auto_reply_addon', { mode: 'boolean' }).notNull().default(false),
    cancelAtPeriodEnd: integer('cancel_at_period_end', { mode: 'boolean' }).notNull().default(false),
    currentPeriodStart: ms('current_period_start'),
    currentPeriodEnd: ms('current_period_end'),
    canceledAt: ms('canceled_at'),
    endedAt: ms('ended_at'),
    stripeSyncedAt: ms('stripe_synced_at').notNull(),
    ...timestamps,
  },
  (t) => [index('agent_call_subscription_brand_idx').on(t.brandId, t.status, t.currentPeriodEnd)],
)

export const agentCallFreeWeeklyUsage = sqliteTable(
  'agent_call_free_weekly_usage',
  {
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    weekStartMs: integer('week_start_ms').notNull(),
    callCount: integer('call_count').notNull(),
    updatedAt: timestamps.updatedAt,
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.weekStartMs] }),
    check('agent_call_free_weekly_usage_count_valid', sql`${t.callCount} > 0`),
  ],
)

// Claim log for the one-time-per-week email sent when a user first hits their free weekly MCP limit.
// sent_at stays null when the email send failed so the claim is never retried in the same week.
export const agentCallFreeWeeklyAlert = sqliteTable(
  'agent_call_free_weekly_alert',
  {
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    weekStartMs: integer('week_start_ms').notNull(),
    createdAt: timestamps.createdAt,
    sentAt: ms('sent_at'),
  },
  (t) => [primaryKey({ columns: [t.userId, t.weekStartMs] })],
)

export const agentCallPeriodUsage = sqliteTable(
  'agent_call_period_usage',
  {
    brandId: text('brand_id').notNull(),
    periodStartMs: integer('period_start_ms').notNull(),
    callCount: integer('call_count').notNull(),
    updatedAt: timestamps.updatedAt,
  },
  (t) => [primaryKey({ columns: [t.brandId, t.periodStartMs] })],
)

export const agentCallLimitAlert = sqliteTable(
  'agent_call_limit_alert',
  {
    brandId: text('brand_id').notNull(),
    periodStartMs: integer('period_start_ms').notNull(),
    limitCalls: integer('limit_calls').notNull(),
    createdAt: timestamps.createdAt,
    sentAt: ms('sent_at'),
  },
  (t) => [primaryKey({ columns: [t.brandId, t.periodStartMs, t.limitCalls] })],
)

// One row per billing event already sent to PostHog (src/server/billing/analytics.ts) or, with a `slack:` key, to Slack
// (src/server/billing/slack-alerts.ts), so a repeated Stripe delivery is not sent again.
export const billingAnalyticsEvent = sqliteTable('billing_analytics_event', {
  eventKey: text('event_key').primaryKey(),
  createdAt: timestamps.createdAt,
})

// Every admitted metered MCP call per brand per Monday 00:00 UTC week, on either plan (src/server/billing/weekly-usage.ts).
export const agentCallWeeklyUsage = sqliteTable(
  'agent_call_weekly_usage',
  {
    brandId: text('brand_id').notNull(),
    weekStartMs: integer('week_start_ms').notNull(),
    callCount: integer('call_count').notNull(),
    updatedAt: timestamps.updatedAt,
  },
  (t) => [primaryKey({ columns: [t.brandId, t.weekStartMs] }), check('agent_call_weekly_usage_count_valid', sql`${t.callCount} > 0`)],
)

// Claim log for internal Slack alerts: the primary key makes each (brand, week, threshold) alert send at most once.
// sent_at stays null when the Slack post failed.
export const agentCallWeeklyAlert = sqliteTable(
  'agent_call_weekly_alert',
  {
    brandId: text('brand_id').notNull(),
    weekStartMs: integer('week_start_ms').notNull(),
    threshold: integer('threshold').notNull(),
    kind: text('kind', { enum: AGENT_CALL_ALERT_KINDS })
      .notNull()
      .references(() => agentCallAlertKind.code),
    createdAt: timestamps.createdAt,
    sentAt: ms('sent_at'),
  },
  (t) => [primaryKey({ columns: [t.brandId, t.weekStartMs, t.threshold] })],
)

// The public changelog and the app's What's new (src/server/changelog.ts), written by `npm run changelog:publish`.
export const changelogEntry = sqliteTable('changelog_entry', {
  slug: text('slug').primaryKey(),
  title: text('title').notNull(),
  date: text('date').notNull(),
  version: text('version').notNull().unique(),
  category: text('category', { mode: 'json' }).$type<Category[]>().notNull(),
  summary: text('summary').notNull(),
  shortVideoUrl: text('short_video_url'),
  longVideoUrl: text('long_video_url'),
  prNumbers: text('pr_numbers', { mode: 'json' }).$type<number[]>().notNull(),
  inApp: integer('in_app', { mode: 'boolean' }).notNull(),
  body: text('body').notNull(),
  ...timestamps,
})

// Every movement of a brand's prepaid wallet, in microdollars ($1 = 1,000,000). The balance is the sum. `user_id` is who did it. Triggers in the
// migration make it append-only and fix each type's sign. The primary key lets each top-up credit, hold and settlement happen
// once. `reference_id` is the wallet_topup or image_generation. No foreign key to user: a cascade could not delete the rows.
export const walletLedger = sqliteTable(
  'wallet_ledger',
  {
    referenceId: text('reference_id').notNull(),
    entryType: text('entry_type', { enum: WALLET_ENTRY_TYPES })
      .notNull()
      .references(() => walletEntryType.code),
    userId: text('user_id').notNull(),
    // Set on every row: a trigger fills it in for a row written without one, by the version before wallets were per brand.
    brandId: text('brand_id'),
    amountMicros: integer('amount_micros').notNull(),
    createdAt: ms('created_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.referenceId, t.entryType] }),
    index('wallet_ledger_user_idx').on(t.userId, t.createdAt),
    index('wallet_ledger_brand_idx').on(t.brandId, t.createdAt),
  ],
)

// One Stripe Checkout that adds money to a wallet. The id is Stripe's Checkout Session id.
export const walletTopup = sqliteTable(
  'wallet_topup',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    brandId: text('brand_id'),
    amountCents: integer('amount_cents').notNull(),
    status: text('status', { enum: TOPUP_STATUSES })
      .notNull()
      .references(() => walletTopupStatus.code),
    ...timestamps,
  },
  (t) => [index('wallet_topup_user_idx').on(t.userId, t.createdAt)],
)

// One picture an agent asked for with generate_image, paid from the wallet (src/server/library/generate-image.ts).
export const imageGeneration = sqliteTable(
  'image_generation',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    brandId: text('brand_id').notNull(),
    prompt: text('prompt').notNull(),
    settings: text('settings', { mode: 'json' }).$type<ImageSettings>().notNull(),
    referenceAssetIds: text('reference_asset_ids', { mode: 'json' }).$type<string[]>().notNull(),
    // The library picture it becomes, named before it exists so a retried step writes the same one.
    assetId: text('asset_id').notNull(),
    status: text('status', { enum: IMAGE_GENERATION_STATUSES })
      .notNull()
      .references(() => imageGenerationStatus.code),
    holdMicros: integer('hold_micros').notNull(),
    costMicros: integer('cost_micros'),
    errorCode: text('error_code').$type<ImageError>(),
    createdAt: ms('created_at').notNull(),
    finishedAt: ms('finished_at'),
  },
  (t) => [index('image_generation_open_idx').on(t.createdAt).where(sql`${t.status} = 'generating'`)],
)

// One UTC day of the public metrics at /open (src/server/open-metrics.ts). Kept because replies are pruned at 30 days.
export const openMetricsDay = sqliteTable('open_metrics_day', {
  day: text('day').primaryKey(),
  signups: integer('signups').notNull().default(0),
  carousels: integer('carousels').notNull().default(0),
  posts: integer('posts').notNull().default(0),
  activeCreators: integer('active_creators').notNull().default(0),
  autoReplies: integer('auto_replies').notNull().default(0),
  // Levels as of the end of the day, so only known for days the job ran.
  payingCustomers: integer('paying_customers'),
  mrrCents: integer('mrr_cents'),
  mcpCalls: integer('mcp_calls'),
})

// A video a brand is making: the files it's made from (video_asset) and each finished cut (video_draft). Editing happens on
// the creator's machine; glendy keeps the versions (src/server/videos/).
export const video = sqliteTable(
  'video',
  {
    id: text('id').primaryKey(),
    brandId: text('brand_id')
      .notNull()
      .references(() => brand.id, { onDelete: 'cascade' }),
    // Made from the first title and kept when the title changes.
    slug: text('slug').notNull(),
    title: text('title').notNull(),
    description: text('description'),
    status: text('status', { enum: VIDEO_STATUSES })
      .notNull()
      .default('active')
      .references(() => videoStatus.code),
    ...timestamps,
  },
  (t) => [uniqueIndex('video_brand_slug_unique').on(t.brandId, t.slug), index('video_brand_updated_idx').on(t.brandId, t.updatedAt)],
)

// A video's link for people outside the team, and who it lets in (docs/design/video-sharing.md). Its own table, so that
// reading a video never reads its link. No row yet means team only.
export const videoShare = sqliteTable('video_share', {
  videoId: text('video_id')
    .primaryKey()
    .references(() => video.id, { onDelete: 'cascade' }),
  // Readable, not a hash: the team copies the link again and again.
  token: text('token').notNull().unique(),
  access: text('access', { enum: SHARE_ACCESS })
    .notNull()
    .default('team')
    .references(() => videoShareAccess.code),
  // What anyone with the link may do while access is `link`.
  linkRole: text('link_role', { enum: SHARE_ROLES })
    .notNull()
    .default('comment')
    .references(() => videoShareRole.code),
  // From then on the link opens for the team only. Null: it stays on.
  offAt: ms('off_at'),
  allowDownload: integer('allow_download', { mode: 'boolean' }).notNull().default(false),
  showEarlierVersions: integer('show_earlier_versions', { mode: 'boolean' }).notNull().default(false),
  // When a new link last took the place of the old one. Whoever wrote only before that may not know the new one.
  replacedAt: ms('replaced_at'),
  ...timestamps,
})

// Someone outside the team who was given access by email. They must sign in with that address.
export const videoSharePerson = sqliteTable(
  'video_share_person',
  {
    videoId: text('video_id')
      .notNull()
      .references(() => video.id, { onDelete: 'cascade' }),
    // Lower case.
    email: text('email').notNull(),
    role: text('role', { enum: SHARE_ROLES })
      .notNull()
      .references(() => videoShareRole.code),
    invitedByUserId: text('invited_by_user_id').references(() => user.id, { onDelete: 'set null' }),
    // When the video's current link was emailed to them. Null: not yet, or the link was replaced since.
    emailedAt: ms('emailed_at'),
    ...timestamps,
  },
  (t) => [primaryKey({ columns: [t.videoId, t.email] }), index('video_share_person_email_idx').on(t.email)],
)

// Someone who opened a video's link without access and asked for it. The row goes when they get access. A declined one stays,
// so that asking again emails nobody.
export const videoAccessRequest = sqliteTable(
  'video_access_request',
  {
    videoId: text('video_id')
      .notNull()
      .references(() => video.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    message: text('message'),
    declinedAt: ms('declined_at'),
    createdAt: timestamps.createdAt,
  },
  (t) => [primaryKey({ columns: [t.videoId, t.userId] }), index('video_access_request_user_idx').on(t.userId)],
)

// The invite emails someone sent in the last day, for the daily limits (src/server/videos/invites.ts).
export const videoInviteEmail = sqliteTable(
  'video_invite_email',
  {
    id: text('id').primaryKey(),
    sentByUserId: text('sent_by_user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    createdAt: timestamps.createdAt,
  },
  (t) => [index('video_invite_email_sender_idx').on(t.sentByUserId, t.createdAt)],
)

// The file behind an asset or a draft, in the MEDIA bucket under object_key.
const videoFile = () => ({
  videoId: text('video_id')
    .notNull()
    .references(() => video.id, { onDelete: 'cascade' }),
  fileName: text('file_name').notNull(),
  contentType: text('content_type').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  // Read by the client from the file; null when it can't, or they don't apply.
  durationMs: integer('duration_ms'),
  width: integer('width'),
  height: integer('height'),
  status: text('status', { enum: MEDIA_STATUSES })
    .notNull()
    .references(() => mediaStatus.code),
  objectKey: text('object_key').notNull(),
  // The R2 multipart upload while status is 'uploading'; null once complete, and before a file is first sent.
  uploadId: text('upload_id'),
  createdAt: timestamps.createdAt,
})

export const videoAsset = sqliteTable(
  'video_asset',
  {
    id: text('id').primaryKey(),
    ...videoFile(),
    kind: text('kind', { enum: VIDEO_ASSET_KINDS })
      .notNull()
      .references(() => videoAssetKind.code),
    notes: text('notes'),
  },
  (t) => [index('video_asset_video_idx').on(t.videoId, t.createdAt)],
)

export const videoDraft = sqliteTable(
  'video_draft',
  {
    id: text('id').primaryKey(),
    ...videoFile(),
    // 1, 2, 3… An agent's cut has it from the start, so a version can be 'uploading'. One from the browser gets it when its upload completes.
    versionNumber: integer('version_number'),
    title: text('title'),
    changeNote: text('change_note'),
    // The creator's own words that led to this version, as their agent copied them. Null when no agent sent any: a change note is never one.
    prompt: text('prompt'),
    // The review comments the agent was told to address in it. An id stays when its comment is deleted.
    commentIds: text('comment_ids', { mode: 'json' }).$type<string[]>().notNull().default(sql`'[]'`),
    // The version this one follows. Null for the first.
    parentDraftId: text('parent_draft_id').references((): AnySQLiteColumn => videoDraft.id, { onDelete: 'set null' }),
    // Null is the main line. Nothing writes it until forks exist.
    branchName: text('branch_name'),
    posterKey: text('poster_key'),
  },
  (t) => [uniqueIndex('video_draft_version_unique').on(t.videoId, t.versionNumber)],
)

// A review note on a draft, or a reply to one. Replies hang off the note that started the thread, one level deep.
export const videoComment = sqliteTable(
  'video_comment',
  {
    id: text('id').primaryKey(),
    draftId: text('draft_id')
      .notNull()
      .references(() => videoDraft.id, { onDelete: 'cascade' }),
    parentId: text('parent_id').references((): AnySQLiteColumn => videoComment.id, { onDelete: 'cascade' }),
    authorUserId: text('author_user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    // The AI app that wrote it for the author, such as "Claude". Null when they wrote it themselves.
    agent: text('agent'),
    // Written through the video's link by someone outside the team, whatever they are now.
    fromGuest: integer('from_guest', { mode: 'boolean' }).notNull().default(false),
    // Whether only the team sees it, or everyone who can open the video's link. A reply in a team-only thread is team only.
    teamOnly: integer('team_only', { mode: 'boolean' }).notNull().default(true),
    // A reply an agent wrote for guests that nobody in the team has approved yet (src/server/videos/agent-replies.ts).
    // Always team only until then, so whatever keeps those from guests keeps this too.
    unsent: integer('unsent', { mode: 'boolean' }).notNull().default(false),
    body: text('body').notNull(),
    // The moment it's about. Null for the whole video. On a reply, the moment in moment_draft_id where its change shows.
    timeMs: integer('time_ms'),
    // On a reply only: the version time_ms is in, most often a later one than the thread's.
    momentDraftId: text('moment_draft_id').references(() => videoDraft.id, { onDelete: 'set null' }),
    // Set on the note that started the thread, never on a reply.
    resolvedAt: integer('resolved_at', { mode: 'timestamp_ms' }),
    createdAt: timestamps.createdAt,
  },
  (t) => [index('video_comment_draft_idx').on(t.draftId, t.createdAt), index('video_comment_parent_idx').on(t.parentId), index('video_comment_created_idx').on(t.createdAt)],
)

// The replies each guest was emailed about, so that nobody gets one twice (src/server/videos/reply-emails.ts).
export const videoReplyEmail = sqliteTable(
  'video_reply_email',
  {
    commentId: text('comment_id')
      .notNull()
      .references(() => videoComment.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    createdAt: timestamps.createdAt,
  },
  (t) => [primaryKey({ columns: [t.commentId, t.userId] }), index('video_reply_email_user_idx').on(t.userId)],
)

// Guests who want no more emails about the replies on a video.
export const videoReplyEmailStop = sqliteTable(
  'video_reply_email_stop',
  {
    videoId: text('video_id')
      .notNull()
      .references(() => video.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    createdAt: timestamps.createdAt,
  },
  (t) => [primaryKey({ columns: [t.videoId, t.userId] }), index('video_reply_email_stop_user_idx').on(t.userId)],
)

// What happened in a team that it is told about (src/server/notifications/). The rows of one batch are told in one message.
export const notificationEvent = sqliteTable(
  'notification_event',
  {
    // Made from what happened, so that a retry adds none.
    id: text('id').primaryKey(),
    brandId: text('brand_id')
      .notNull()
      .references(() => brand.id, { onDelete: 'cascade' }),
    type: text('type', { enum: NOTIFICATION_TYPES })
      .notNull()
      .references(() => notificationType.code),
    // What it is about, such as the video. Events of one type about the same thing are told together.
    subjectId: text('subject_id').notNull(),
    // What happened to it, such as the comment. The type's `tell` reads both.
    itemId: text('item_id').notNull(),
    // Null: waiting for others until due_at.
    batchId: text('batch_id'),
    dueAt: ms('due_at').notNull(),
    createdAt: timestamps.createdAt,
  },
  (t) => [
    index('notification_event_waiting_idx').on(t.dueAt).where(sql`${t.batchId} IS NULL`),
    index('notification_event_batch_idx').on(t.batchId),
    index('notification_event_brand_idx').on(t.brandId),
    index('notification_event_created_idx').on(t.createdAt),
  ],
)

// One batch for one receiver.
export const notificationDelivery = sqliteTable(
  'notification_delivery',
  {
    batchId: text('batch_id').notNull(),
    // `email:<user id>`. Not a foreign key: whether they still get it is checked as it is sent.
    receiver: text('receiver').notNull(),
    attempts: integer('attempts').notNull().default(0),
    // When to try. Set to the next try before each one, so that no two runs send it, and one that stops halfway is tried
    // again. Null: sent, or given up.
    nextAt: ms('next_at'),
    createdAt: timestamps.createdAt,
  },
  (t) => [
    primaryKey({ columns: [t.batchId, t.receiver] }),
    index('notification_delivery_next_idx').on(t.nextAt).where(sql`${t.nextAt} IS NOT NULL`),
    index('notification_delivery_created_idx').on(t.createdAt),
  ],
)

// Whether someone in a team wants the emails of a type about one thing, such as a video. No row: they do.
export const notificationEmail = sqliteTable(
  'notification_email',
  {
    brandId: text('brand_id').notNull(),
    userId: text('user_id').notNull(),
    type: text('type', { enum: NOTIFICATION_TYPES })
      .notNull()
      .references(() => notificationType.code),
    // As in notification_event.
    subjectId: text('subject_id').notNull(),
    enabled: integer('enabled', { mode: 'boolean' }).notNull(),
    ...timestamps,
  },
  (t) => [
    primaryKey({ columns: [t.brandId, t.userId, t.type, t.subjectId] }),
    foreignKey({ columns: [t.brandId, t.userId], foreignColumns: [brandMember.brandId, brandMember.userId] }).onDelete('cascade'),
  ],
)

// The uploads attached to a review comment or a reply, in order. A link may come before its file is here: the comment
// shows it on its way, and Uploads lists it once it is ready.
export const videoCommentAttachment = sqliteTable(
  'video_comment_attachment',
  {
    commentId: text('comment_id')
      .notNull()
      .references(() => videoComment.id, { onDelete: 'cascade' }),
    assetId: text('asset_id')
      .notNull()
      .references(() => brandAsset.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
  },
  (t) => [primaryKey({ columns: [t.commentId, t.assetId] }), index('video_comment_attachment_asset_idx').on(t.assetId)],
)

// A key for the public REST API: one person's access to one brand. It goes with their membership. Only the hash of its
// secret is kept; `prefix` is the start of it, to tell keys apart in the list.
export const apiKey = sqliteTable(
  'api_key',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    brandId: text('brand_id').notNull(),
    name: text('name').notNull(),
    prefix: text('prefix').notNull(),
    keyHash: text('key_hash').notNull().unique(),
    scopes: text('scopes', { mode: 'json' }).$type<ApiScope[]>().notNull(),
    // The rate limit's current window and the requests counted in it.
    windowStart: integer('window_start').notNull().default(0),
    windowCount: integer('window_count').notNull().default(0),
    lastUsedAt: ms('last_used_at'),
    revokedAt: ms('revoked_at'),
    ...timestamps,
  },
  (t) => [
    foreignKey({ columns: [t.brandId, t.userId], foreignColumns: [brandMember.brandId, brandMember.userId] }).onDelete('cascade'),
    index('api_key_user_idx').on(t.userId, t.createdAt),
    index('api_key_brand_idx').on(t.brandId, t.userId),
  ],
)

// The audit trail of API keys: made, revoked, and every request that could change something. `action` is `key_created`,
// `key_revoked` or the operation called, and `user_id` is who did it: an admin can revoke a teammate's key. It outlives the key, so `key_id` references nothing.
export const apiKeyEvent = sqliteTable(
  'api_key_event',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    keyId: text('key_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    brandId: text('brand_id')
      .notNull()
      .references(() => brand.id, { onDelete: 'cascade' }),
    action: text('action').notNull(),
    status: integer('status'),
    requestId: text('request_id'),
    createdAt: timestamps.createdAt,
  },
  (t) => [index('api_key_event_key_idx').on(t.keyId, t.createdAt), index('api_key_event_created_idx').on(t.createdAt)],
)

// What an API request with an Idempotency-Key answered, to answer its retries the same. A row without a `status` is a
// request still running. Both the client's key and the request are kept only as hashes.
export const apiIdempotency = sqliteTable(
  'api_idempotency',
  {
    apiKeyId: text('api_key_id')
      .notNull()
      .references(() => apiKey.id, { onDelete: 'cascade' }),
    keyHash: text('key_hash').notNull(),
    requestHash: text('request_hash').notNull(),
    status: integer('status'),
    body: text('body'),
    location: text('location'),
    createdAt: ms('created_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.apiKeyId, t.keyHash] }), index('api_idempotency_created_idx').on(t.createdAt)],
)
