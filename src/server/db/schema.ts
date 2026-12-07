import { sql } from 'drizzle-orm'
import { check, foreignKey, index, integer, primaryKey, real, sqliteTable, text, unique, uniqueIndex, type AnySQLiteColumn } from 'drizzle-orm/sqlite-core'
import { CONNECT_FEATURES } from '#/lib/connect'
import { REPLY_DM_MODES, REPLY_RULE_STATUSES, REPLY_SEND_STATES, REPLY_TARGETS, REPLY_TRIGGERS, type ReplyFailure } from '#/lib/replies'
import type { CarouselError, CarouselProgress, ExportError, PhotoEditError, PostError, TaskInput, TurnError } from '#/lib/carousel'
import { ASPECTS, type Op, type Slide } from '#/lib/carousel-doc'
import type { PublishError } from '#/lib/publish'
import { WAITLIST_SOURCES } from '#/lib/waitlist'
import type { ChatRefs, LiveReply, StoredModelMessage } from '#/server/carousel/chat'

const timestamps = {
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
    .notNull()
    .default(sql`(unixepoch() * 1000)`)
    .$onUpdate(() => new Date()),
}

// The landing page's waitlist: one row per address, stored lowercased, and the form it came from.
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

export const USE_CASES = ['creator', 'manager', 'exploring'] as const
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

export const PLATFORMS = ['tiktok', 'instagram', 'facebook'] as const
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

// queued → uploading → processing → published. `failed` means the platform definitely has no post;
// `unconfirmed` means it may have one (an error after it took the media, or polling gave up), so never retry blindly.
export const PUBLISH_STATUSES = ['queued', 'uploading', 'processing', 'published', 'failed', 'unconfirmed'] as const
export const publishStatus = lookupTable('publish_status', PUBLISH_STATUSES)

// What a downloaded file is to its post. `audio` is Instagram's separate music track.
export const ASSET_ROLES = ['video', 'image', 'audio', 'cover'] as const
export const assetRole = lookupTable('asset_role', ASSET_ROLES)

// queued → scraping → downloading → (a video: transcribing → storyboarding) → ready, or failed from any of them.
// A post nobody asked to process has none (docs/design/video-to-carousel.md).
export const POST_PROCESS_STATUSES = ['queued', 'scraping', 'downloading', 'transcribing', 'storyboarding', 'ready', 'failed'] as const
export const postProcessStatus = lookupTable('post_process_status', POST_PROCESS_STATUSES)

// What a board source is (docs/design/carousel-boards.md). `post` is a video the creator posted; uploads come later.
export const SOURCE_KINDS = ['post'] as const
export const sourceKind = lookupTable('source_kind', SOURCE_KINDS)

// generating → draft, or failed → generating again under a new attempt (docs/design/carousel-editor.md).
export const CAROUSEL_STATUSES = ['generating', 'draft', 'failed'] as const
export const carouselStatus = lookupTable('carousel_status', CAROUSEL_STATUSES)

// Who wrote a carousel revision. `system` writes the generated draft, `agent` a Glendy task's edit (in the creator's undo
// stack); `mcp` comes later.
export const ACTOR_VIAS = ['web', 'system', 'agent'] as const
export const actorVia = lookupTable('actor_via', ACTOR_VIAS)

// Where a slide photo came from: a frame cut from a source video, an edit of a photo, or a file the creator uploaded.
// `generated` comes later.
export const PHOTO_ORIGINS = ['frame', 'edit', 'upload'] as const
export const photoOrigin = lookupTable('photo_origin', PHOTO_ORIGINS)

// Who said a board chat message: the creator, or Glendy (with its tool calls).
export const MESSAGE_ROLES = ['user', 'assistant'] as const
export const messageRole = lookupTable('message_role', MESSAGE_ROLES)

// Glendy's answer to one message (docs/design/carousel-boards.md, "glendy_turn"): queued, then it waits for the board's
// sources to be processed, then it runs, and ends done or failed. A failed turn can run again under a new attempt.
export const TURN_STATUSES = ['queued', 'waiting_for_sources', 'running', 'done', 'failed'] as const
export const ACTIVE_TURN_STATUSES = ['queued', 'waiting_for_sources', 'running'] as const satisfies readonly (typeof TURN_STATUSES)[number][]
export const turnStatus = lookupTable('glendy_turn_status', TURN_STATUSES)

// A Glendy task (docs/design/carousel-boards.md, "glendy_task"): queued past its turn's cap of running tasks, then it
// runs, and ends done or failed. A failed task can run again under a new attempt.
export const TASK_STATUSES = ['queued', 'running', 'done', 'failed'] as const
export const ACTIVE_TASK_STATUSES = ['queued', 'running'] as const satisfies readonly (typeof TASK_STATUSES)[number][]
export const taskStatus = lookupTable('glendy_task_status', TASK_STATUSES)

// What a task does: drafts a new carousel, edits one, or adds alternates to a slide. Only create runs for now.
export const TASK_KINDS = ['create', 'edit', 'vary'] as const
export const taskKind = lookupTable('glendy_task_kind', TASK_KINDS)

export const PHOTO_EDIT_STATUSES = ['working', 'ready', 'failed', 'cancelled'] as const
export const photoEditStatus = lookupTable('photo_edit_status', PHOTO_EDIT_STATUSES)

export const CAROUSEL_EXPORT_STATUSES = ['rendering', 'ready', 'failed'] as const
export const carouselExportStatus = lookupTable('carousel_export_status', CAROUSEL_EXPORT_STATUSES)

// What a photo edit does. Free text, not a lookup table, like error codes.
export const PHOTO_EDITS = ['remove_captions'] as const

export const LOOKUP_TABLES = [
  [useCase, USE_CASES],
  [referralSource, REFERRAL_SOURCES],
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
  [assetRole, ASSET_ROLES],
  [postProcessStatus, POST_PROCESS_STATUSES],
  [sourceKind, SOURCE_KINDS],
  [carouselStatus, CAROUSEL_STATUSES],
  [actorVia, ACTOR_VIAS],
  [photoOrigin, PHOTO_ORIGINS],
  [photoEditStatus, PHOTO_EDIT_STATUSES],
  [carouselExportStatus, CAROUSEL_EXPORT_STATUSES],
  [messageRole, MESSAGE_ROLES],
  [turnStatus, TURN_STATUSES],
  [taskStatus, TASK_STATUSES],
  [taskKind, TASK_KINDS],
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
  ...timestamps,
})

// What Glendy makes content for. Owns its social connections.
export const brand = sqliteTable(
  'brand',
  {
    id: text('id').primaryKey(),
    ownerUserId: text('owner_user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('brand_owner_name_unique').on(t.ownerUserId, sql`lower(${t.name})`),
    check('brand_name_length', sql`length(trim(${t.name})) BETWEEN 1 AND 80`),
  ],
)

const ms = (name: string) => integer(name, { mode: 'timestamp_ms' })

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
    avatarUrl: text('avatar_url'),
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
    // A PostError from src/lib/carousel.ts. Free text, like publish_job.error_code.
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
    // The R2 multipart upload while status is 'uploading'; null once complete.
    uploadId: text('upload_id'),
    ...timestamps,
  },
  (t) => [index('media_brand_idx').on(t.brandId, t.createdAt)],
)

// One attempt to publish one media file to one account. The PUBLISH Workflow moves it through its statuses.
export const publishJob = sqliteTable(
  'publish_job',
  {
    id: text('id').primaryKey(),
    brandId: text('brand_id')
      .notNull()
      .references(() => brand.id, { onDelete: 'cascade' }),
    socialAccountId: text('social_account_id').notNull(),
    platform: text('platform', { enum: PLATFORMS }).notNull(),
    mediaId: text('media_id')
      .notNull()
      .references(() => media.id, { onDelete: 'cascade' }),
    createdByUserId: text('created_by_user_id')
      .notNull()
      .references(() => user.id),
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
    ...timestamps,
  },
  (t) => [
    foreignKey({
      columns: [t.socialAccountId, t.platform],
      foreignColumns: [socialAccount.id, socialAccount.platform],
    }).onDelete('cascade'),
    index('publish_job_brand_idx').on(t.brandId, t.createdAt),
  ],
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

// A brand's workspace (docs/design/carousel-boards.md): its sources, photos and carousels. Deleting it deletes them.
export const board = sqliteTable(
  'board',
  {
    // The client may supply a uuid, so a retried create is idempotent.
    id: text('id').primaryKey(),
    brandId: text('brand_id')
      .notNull()
      .references(() => brand.id, { onDelete: 'cascade' }),
    createdByUserId: text('created_by_user_id')
      .notNull()
      .references(() => user.id),
    title: text('title').notNull().default(''),
    ...timestamps,
  },
  (t) => [index('board_brand_idx').on(t.brandId, t.updatedAt)],
)

// Material Glendy reads on a board: a hub post for now. It has no status: readiness is the post's processing, which is
// shared, so a post another board uses is never processed again.
export const boardSource = sqliteTable(
  'board_source',
  {
    id: text('id').primaryKey(),
    boardId: text('board_id')
      .notNull()
      .references(() => board.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: SOURCE_KINDS })
      .notNull()
      .references(() => sourceKind.code),
    // Set when kind is `post`.
    postId: text('post_id').references(() => post.id, { onDelete: 'cascade' }),
    addedByUserId: text('added_by_user_id')
      .notNull()
      .references(() => user.id),
    createdAt: timestamps.createdAt,
  },
  (t) => [
    uniqueIndex('board_source_post_unique').on(t.boardId, t.postId).where(sql`${t.postId} IS NOT NULL`),
    index('board_source_post_idx').on(t.postId),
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
export const videoTranscript = sqliteTable('video_transcript', {
  assetId: text('asset_id')
    .primaryKey()
    .references(() => postAsset.id, { onDelete: 'cascade' }),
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

// One storyboard image: up to `columns × rows` frames, one every `interval_ms` from `start_ms`, row by row.
// Frame i is at start_ms + i × interval_ms in cell (i mod columns, i div columns), so frames need no rows.
export const storyboardSheet = sqliteTable(
  'storyboard_sheet',
  {
    assetId: text('asset_id')
      .notNull()
      .references(() => postAsset.id, { onDelete: 'cascade' }),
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
  },
  (t) => [primaryKey({ columns: [t.assetId, t.sheet] })],
)

// A carousel on a board, edited by op batches (docs/design/carousel-editor.md, "Data model"). Its slides are
// rows (carousel_slot, carousel_slide); readers assemble them into one CarouselDoc (docs/design/carousel-boards.md).
export const carousel = sqliteTable(
  'carousel',
  {
    id: text('id').primaryKey(),
    boardId: text('board_id')
      .notNull()
      .references(() => board.id, { onDelete: 'cascade' }),
    // Copied from the board so lists and ownership checks need no join.
    brandId: text('brand_id')
      .notNull()
      .references(() => brand.id, { onDelete: 'cascade' }),
    createdByUserId: text('created_by_user_id')
      .notNull()
      .references(() => user.id),
    status: text('status', { enum: CAROUSEL_STATUSES })
      .notNull()
      .references(() => carouselStatus.code),
    // The CAROUSEL Workflow instance id is `${id}-${attempt}`, so an old instance can't write.
    attempt: integer('attempt').notNull().default(1),
    errorCode: text('error_code').$type<CarouselError>(),
    errorDetail: text('error_detail'),
    // The document's title and slide shape.
    title: text('title').notNull().default(''),
    aspect: text('aspect', { enum: ASPECTS }).notNull().default('4:5'),
    // 0 while generating. The optimistic lock: every write is `WHERE revision = ?` and adds carousel_revision row revision + 1.
    revision: integer('revision').notNull().default(0),
    // The model that wrote the draft.
    model: text('model'),
    // While generating: what the draft has come to so far, for a client to show. Cleared when the draft is saved.
    progress: text('progress', { mode: 'json' }).$type<CarouselProgress>(),
    // Where the creator put it on the board's canvas, in world units. Null until moved: the canvas places it itself.
    boardX: real('board_x'),
    boardY: real('board_y'),
    ...timestamps,
  },
  (t) => [index('carousel_board_idx').on(t.boardId, t.createdAt), index('carousel_brand_idx').on(t.brandId, t.updatedAt)],
)

// A place in a carousel's order. Its position is fractional, so a move rewrites one row.
export const carouselSlot = sqliteTable(
  'carousel_slot',
  {
    carouselId: text('carousel_id')
      .notNull()
      .references(() => carousel.id, { onDelete: 'cascade' }),
    id: text('id').notNull(),
    position: real('position').notNull(),
    createdAt: timestamps.createdAt,
  },
  (t) => [primaryKey({ columns: [t.carouselId, t.id] })],
)

// A slide in a slot: its id is the document's slide id, and its content the slide's layers. The selected slide of each
// slot, in slot order, is the carousel's document.
export const carouselSlide = sqliteTable(
  'carousel_slide',
  {
    id: text('id').primaryKey(),
    carouselId: text('carousel_id')
      .notNull()
      .references(() => carousel.id, { onDelete: 'cascade' }),
    slotId: text('slot_id').notNull(),
    content: text('content', { mode: 'json' }).$type<Slide['layers']>().notNull(),
    selected: integer('selected', { mode: 'boolean' }).notNull().default(true),
    // Its place among the slot's alternates, oldest first. Kept while selected, and unread then.
    position: integer('position').notNull().default(0),
    ...timestamps,
  },
  (t) => [
    foreignKey({ columns: [t.carouselId, t.slotId], foreignColumns: [carouselSlot.carouselId, carouselSlot.id] }).onDelete('cascade'),
    // For foreign keys that name a slide of one carousel, such as a photo edit's.
    unique('carousel_slide_carousel_id_unique').on(t.carouselId, t.id),
    uniqueIndex('carousel_slide_selected_unique').on(t.carouselId, t.slotId).where(sql`${t.selected} = 1`),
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
    // The Glendy task that wrote it, for an \`agent\` revision.
    taskId: text('task_id').references((): AnySQLiteColumn => glendyTask.id, { onDelete: 'set null' }),
    ops: text('ops', { mode: 'json' }).$type<Op[]>().notNull(),
    inverse: text('inverse', { mode: 'json' }).$type<Op[]>().notNull(),
    // The revision this one undoes.
    undoes: integer('undoes'),
    createdAt: timestamps.createdAt,
  },
  (t) => [primaryKey({ columns: [t.carouselId, t.revision] }), unique('carousel_revision_batch_unique').on(t.carouselId, t.batchId)],
)

// A board's one chat with Glendy (docs/design/carousel-boards.md, "chat_message"), in order by seq: the model's
// message shape, with images kept in R2 and named by key. A creator's message has the client's id, so a double send
// inserts once, and starts a turn; Glendy's messages carry the turn that wrote them.
export const chatMessage = sqliteTable(
  'chat_message',
  {
    id: text('id').primaryKey(),
    boardId: text('board_id')
      .notNull()
      .references(() => board.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    role: text('role', { enum: MESSAGE_ROLES })
      .notNull()
      .references(() => messageRole.code),
    content: text('content', { mode: 'json' }).$type<StoredModelMessage[]>().notNull(),
    // What the creator tagged in the message. Null for now: tags come with editing many carousels.
    refs: text('refs', { mode: 'json' }).$type<ChatRefs>(),
    // The turn the message started or belongs to. Not a foreign key: a turn names the message that started it.
    turnId: text('turn_id'),
    createdAt: timestamps.createdAt,
  },
  (t) => [unique('chat_message_seq_unique').on(t.boardId, t.seq), index('chat_message_turn_idx').on(t.turnId, t.seq)],
)

// Glendy's answer to one creator message, run by the TURN Workflow, instance `${id}-${attempt}`. It has the board's
// sources processed, then Glendy answers and starts its tasks, and it ends once they all have. One turn at a time per
// board.
export const glendyTurn = sqliteTable(
  'glendy_turn',
  {
    id: text('id').primaryKey(),
    boardId: text('board_id')
      .notNull()
      .references(() => board.id, { onDelete: 'cascade' }),
    triggerMessageId: text('trigger_message_id')
      .notNull()
      .unique()
      .references(() => chatMessage.id, { onDelete: 'cascade' }),
    status: text('status', { enum: TURN_STATUSES })
      .notNull()
      .references(() => turnStatus.code),
    attempt: integer('attempt').notNull().default(1),
    // The reply Glendy is writing or running, until its results are saved; null between replies.
    live: text('live', { mode: 'json' }).$type<LiveReply>(),
    errorCode: text('error_code').$type<TurnError>(),
    errorDetail: text('error_detail'),
    createdAt: timestamps.createdAt,
    finishedAt: integer('finished_at', { mode: 'timestamp_ms' }),
  },
  (t) => [
    uniqueIndex('glendy_turn_active_unique')
      .on(t.boardId)
      .where(sql`${t.status} IN ('queued', 'waiting_for_sources', 'running')`),
    index('glendy_turn_board_idx').on(t.boardId, t.createdAt),
  ],
)

// One worker a turn started with a tool call, create_carousel or edit_carousel, run by the CAROUSEL Workflow. Its id is derived
// from (turn, key), the call's id, so a step that runs again converges on the same row. Its own chat with the model is
// glendy_task_message; the board's chat shows it as the call's step.
export const glendyTask = sqliteTable(
  'glendy_task',
  {
    id: text('id').primaryKey(),
    turnId: text('turn_id')
      .notNull()
      .references(() => glendyTurn.id, { onDelete: 'cascade' }),
    boardId: text('board_id')
      .notNull()
      .references(() => board.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: TASK_KINDS })
      .notNull()
      .references(() => taskKind.code),
    // The id of the tool call that started it, unique per turn.
    key: text('key').notNull(),
    // The carousel it works on. A create task makes it with the task.
    carouselId: text('carousel_id').references(() => carousel.id, { onDelete: 'set null' }),
    input: text('input', { mode: 'json' }).$type<TaskInput>().notNull(),
    status: text('status', { enum: TASK_STATUSES })
      .notNull()
      .references(() => taskStatus.code),
    attempt: integer('attempt').notNull().default(1),
    // The reply the task's model is writing or running, until its results are saved; null between replies.
    live: text('live', { mode: 'json' }).$type<LiveReply>(),
    errorCode: text('error_code').$type<TurnError>(),
    errorDetail: text('error_detail'),
    createdAt: timestamps.createdAt,
    finishedAt: integer('finished_at', { mode: 'timestamp_ms' }),
  },
  (t) => [
    unique('glendy_task_turn_key_unique').on(t.turnId, t.key),
    index('glendy_task_board_idx').on(t.boardId, t.createdAt),
    index('glendy_task_carousel_idx').on(t.carouselId),
  ],
)

// A task's chat with its model, in order by seq, in the board chat's message shape. The first is the brief.
export const glendyTaskMessage = sqliteTable(
  'glendy_task_message',
  {
    id: text('id').primaryKey(),
    taskId: text('task_id')
      .notNull()
      .references(() => glendyTask.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    role: text('role', { enum: MESSAGE_ROLES })
      .notNull()
      .references(() => messageRole.code),
    content: text('content', { mode: 'json' }).$type<StoredModelMessage[]>().notNull(),
    createdAt: timestamps.createdAt,
  },
  (t) => [unique('glendy_task_message_seq_unique').on(t.taskId, t.seq)],
)

// A photo on a board: a frame cut from a source video, or an edit of a photo (docs/design/carousel-boards.md). Boards
// never share photos.
export const photo = sqliteTable(
  'photo',
  {
    id: text('id').primaryKey(),
    boardId: text('board_id')
      .notNull()
      .references(() => board.id, { onDelete: 'cascade' }),
    brandId: text('brand_id')
      .notNull()
      .references(() => brand.id, { onDelete: 'cascade' }),
    origin: text('origin', { enum: PHOTO_ORIGINS })
      .notNull()
      .references(() => photoOrigin.code),
    // The source and video a frame was cut from. An edit copies its source's. Null on an upload.
    sourceId: text('source_id').references(() => boardSource.id, { onDelete: 'set null' }),
    assetId: text('asset_id').references(() => postAsset.id, { onDelete: 'set null' }),
    // The video moment. An edit copies its source's. Null on an upload.
    timeMs: integer('time_ms'),
    fromPhotoId: text('from_photo_id'),
    edit: text('edit', { enum: PHOTO_EDITS }),
    r2Key: text('r2_key').notNull().unique(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    createdAt: timestamps.createdAt,
  },
  // A moment is cut once per board.
  (t) => [uniqueIndex('photo_frame_unique').on(t.boardId, t.assetId, t.timeMs).where(sql`${t.origin} = 'frame'`)],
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
    sourcePhotoId: text('source_photo_id')
      .notNull()
      .references(() => photo.id, { onDelete: 'cascade' }),
    edit: text('edit', { enum: PHOTO_EDITS }).notNull(),
    status: text('status', { enum: PHOTO_EDIT_STATUSES })
      .notNull()
      .references(() => photoEditStatus.code),
    resultPhotoId: text('result_photo_id').references(() => photo.id, { onDelete: 'cascade' }),
    // Whether the result was put on the slide. False when the slide moved on to another photo meanwhile.
    applied: integer('applied', { mode: 'boolean' }).notNull().default(false),
    errorCode: text('error_code').$type<PhotoEditError>(),
    model: text('model'),
    attempt: integer('attempt').notNull().default(1),
    createdAt: timestamps.createdAt,
    finishedAt: ms('finished_at'),
  },
  (t) => [
    // The edit goes with its slide.
    foreignKey({ columns: [t.carouselId, t.slideId], foreignColumns: [carouselSlide.carouselId, carouselSlide.id] }).onDelete('cascade'),
    // One working edit per slide at a time.
    uniqueIndex('photo_edit_working_unique').on(t.carouselId, t.slideId).where(sql`${t.status} = 'working'`),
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
    aspect: text('aspect', { enum: ASPECTS }).notNull(),
    status: text('status', { enum: CAROUSEL_EXPORT_STATUSES })
      .notNull()
      .references(() => carouselExportStatus.code),
    errorCode: text('error_code').$type<ExportError>(),
    zipR2Key: text('zip_r2_key'),
    /** Save as style: the style the ready export's slides are copied into, and how many of them it holds once copied. */
    styleId: text('style_id').references((): AnySQLiteColumn => carouselStyle.id, { onDelete: 'set null' }),
    styleAdded: integer('style_added'),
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
    /** The carousel this slide was saved from with Save as style. */
    sourceCarouselId: text('source_carousel_id').references(() => carousel.id, { onDelete: 'set null' }),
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
    // One to three replies; each comment gets one of them, picked from its id.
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
    // One all-posts rule and one rule per post, per connection.
    uniqueIndex('reply_rule_all_posts_unique').on(t.connectionId).where(sql`${t.target} = 'all_posts'`),
    uniqueIndex('reply_rule_post_unique').on(t.connectionId, t.mediaId).where(sql`${t.target} = 'post'`),
    index('reply_rule_brand_idx').on(t.brandId, t.createdAt),
  ],
)

// One matched comment and what glendy sent for it. A comment that matches no rule stores nothing. The row is the claim:
// its unique indexes make a replayed webhook, or a second comment by the same person on the same post, send nothing.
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
    // While a send waits for an hourly cap or Instagram's rate limit: when it may go out.
    waitUntil: ms('wait_until'),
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
    unique('reply_event_person_unique').on(t.connectionId, t.mediaId, t.commenterId),
    index('reply_event_brand_time_idx').on(t.brandId, t.receivedAt),
    index('reply_event_reply_state_idx').on(t.replyState, t.updatedAt),
    index('reply_event_reply_comment_idx').on(t.connectionId, t.replyCommentId),
    index('reply_event_dm_state_idx').on(t.dmState, t.updatedAt),
    index('reply_event_link_state_idx').on(t.linkState, t.updatedAt),
    index('reply_event_received_idx').on(t.receivedAt),
  ],
)

// Sends per Instagram account per hour, counted before each send (src/server/replies/limits.ts). Old windows are pruned.
export const replyRate = sqliteTable(
  'reply_rate',
  {
    // "public:{ig-id}" or "private:{ig-id}".
    key: text('key').notNull(),
    windowStart: ms('window_start').notNull(),
    count: integer('count').notNull(),
  },
  (t) => [primaryKey({ columns: [t.key, t.windowStart] })],
)
