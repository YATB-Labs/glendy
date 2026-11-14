import { sql } from 'drizzle-orm'
import { check, index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'

const timestamps = {
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
    .notNull()
    .default(sql`(unixepoch() * 1000)`)
    .$onUpdate(() => new Date()),
}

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

export const LOOKUP_TABLES = [
  [useCase, USE_CASES],
  [referralSource, REFERRAL_SOURCES],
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
