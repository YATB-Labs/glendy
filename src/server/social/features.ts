// What a connect asks for (docs/design/connected-accounts.md, "Choosing what glendy may do"): the features the person
// picks, the scopes each one needs on each platform, and which combinations can be asked for right now. The only place
// that maps features to scopes.
import { inArray, sql } from 'drizzle-orm'
import { CONNECT_FEATURES, type AccessAllow, type AccessState, type ConnectFeature } from '#/lib/connect'
import { db } from '#/server/db/client'
import { socialConnection, socialConnectionFeature } from '#/server/db/schema'
import { commentAutoReplyEnabled } from '#/server/replies/flag'
import { INSTAGRAM_REPLY_SCOPES, metaConfigId } from './meta'
import { tiktokPublishEnabled } from './tiktok'
import type { Platform } from './types'

/** What every connect asks for, whatever was picked, so glendy can tell which account it is. */
export const BASE_SCOPES = {
  tiktok: ['user.info.basic'],
  instagram: ['instagram_basic'],
  facebook: ['pages_show_list'],
} as const satisfies Record<Platform, readonly string[]>

/** The scopes each feature adds on top of BASE_SCOPES. */
export const FEATURE_SCOPES = {
  tiktok: { view: ['user.info.profile', 'user.info.stats', 'video.list'], publish: ['video.publish'] },
  instagram: {
    view: ['instagram_manage_insights'],
    publish: ['instagram_content_publish'],
    replies: INSTAGRAM_REPLY_SCOPES,
  },
  facebook: {
    view: ['pages_read_engagement', 'business_management'],
    publish: ['pages_manage_posts'],
  },
} as const satisfies Record<Platform, Partial<Record<ConnectFeature, readonly string[]>>>

/** Scopes asked for beyond what a feature needs: TikTok's video.upload comes with Direct Post, so the grant covers
 *  every Content Posting scope the app has, but posting works without it. */
const EXTRA: Partial<Record<Platform, Partial<Record<ConnectFeature, readonly string[]>>>> = { tiktok: { publish: ['video.upload'] } }

/** What the picker lets a person choose from. Facebook Pages has no picker yet: a Page connect always asks for viewing
 *  and posting, the one Pages configuration. */
const PICKABLE: Record<Platform, readonly ConnectFeature[]> = {
  tiktok: ['view', 'publish'],
  instagram: ['view', 'publish', 'replies'],
  facebook: [],
}
const FIXED: Partial<Record<Platform, readonly ConnectFeature[]>> = { facebook: ['view', 'publish'] }
/** A feature every selection on the platform includes. Instagram's is viewing: a reply rule picks one of the account's
 *  posts, and Meta has a configuration only for selections with it. */
const REQUIRED: Partial<Record<Platform, ConnectFeature>> = { instagram: 'view' }

/** A selection in the one order every list uses. */
const ordered = (features: readonly ConnectFeature[]) => (['view', 'publish', 'replies'] as const).filter((f) => features.includes(f))

const scopesOf = (platform: Platform, feature: ConnectFeature): readonly string[] =>
  (FEATURE_SCOPES[platform] as Partial<Record<ConnectFeature, readonly string[]>>)[feature] ?? []

/** The scopes the features need, identity included. Health and capabilities compare the grant with these. */
export const neededScopes = (platform: Platform, features: readonly ConnectFeature[]) => [
  ...new Set([...BASE_SCOPES[platform], ...ordered(features).flatMap((f) => scopesOf(platform, f))]),
]

/** The scopes a connect asks the platform for. A grant is recorded only within these. */
export const requestedScopes = (platform: Platform, features: readonly ConnectFeature[]) => [
  ...new Set([...neededScopes(platform, features), ...ordered(features).flatMap((f) => EXTRA[platform]?.[f] ?? [])]),
]

/** Whether the scopes hold everything a feature needs. */
export const hasFeature = (platform: Platform, feature: ConnectFeature, scopes: readonly string[]) =>
  scopesOf(platform, feature).length > 0 && neededScopes(platform, [feature]).every((s) => scopes.includes(s))


/**
 * Whether glendy can ask for exactly this selection now. Never a broader one instead: TikTok takes any subset as scopes
 * (posting only while TIKTOK_PUBLISH_ENABLED is on); Instagram needs viewing in every selection and the selection's own
 * login configuration, and replies only while COMMENT_AUTO_REPLY_ENABLED is on; Pages take their fixed pair.
 */
export function comboAvailable(platform: Platform, features: readonly ConnectFeature[], repliesEnabled = commentAutoReplyEnabled()) {
  const picked = ordered(features)
  if (picked.length === 0 || picked.length !== new Set(features).size) return false
  const fixed = FIXED[platform]
  if (fixed) return picked.join() === ordered(fixed).join() && Boolean(metaConfigId('facebook', picked))
  if (picked.some((f) => !PICKABLE[platform].includes(f))) return false
  const required = REQUIRED[platform]
  if (required && !picked.includes(required)) return false
  if (platform === 'tiktok') return !picked.includes('publish') || tiktokPublishEnabled()
  if (picked.includes('replies') && !repliesEnabled) return false
  return Boolean(metaConfigId('instagram', picked))
}

/** Every selection glendy can ask for on the platform now, for the picker. */
export function availableCombos(platform: Platform, repliesEnabled = commentAutoReplyEnabled()): ConnectFeature[][] {
  const fixed = FIXED[platform]
  const options = PICKABLE[platform]
  const subsets = fixed
    ? [[...fixed]]
    : Array.from({ length: 2 ** options.length - 1 }, (_, i) => options.filter((_, bit) => (i + 1) & (1 << bit)))
  return subsets.filter((s) => comboAvailable(platform, s, repliesEnabled)).map(ordered)
}

/** The features that are part of at least one available selection. */
export const availableFeatures = (platform: Platform, repliesEnabled = commentAutoReplyEnabled()): ConnectFeature[] =>
  ordered(availableCombos(platform, repliesEnabled).flat())

/** The selection a client that names none gets: viewing and posting, as every connect asked for before the picker, or
 *  failing that the first available one. Never replies. */
export function defaultCombo(platform: Platform): ConnectFeature[] | null {
  const combos = availableCombos(platform, false).filter((c) => !c.includes('replies'))
  return combos.find((c) => c.join() === 'view,publish') ?? combos[0] ?? null
}

/** Comment auto-replies can be offered: the flag is on and at least one Instagram combination with replies exists. */
export const repliesAvailable = (repliesEnabled = commentAutoReplyEnabled()) =>
  availableFeatures('instagram', repliesEnabled).includes('replies')

/** What a connection made before features were recorded asked for: what its grant covers, and always viewing, which
 *  every connect asked for then. So an old connection stays as healthy as it was. */
export const legacyFeatures = (platform: Platform, scopes: readonly string[]): ConnectFeature[] =>
  ordered(['view', ...(['publish', 'replies'] as const).filter((f) => hasFeature(platform, f, scopes))])

/**
 * What a feature may use: the stored scopes (the latest grant with the flag on, the union of every grant with it off)
 * narrowed to the scopes that identify the account plus those of the features its user picked. Switching a feature off
 * turns it off here, whatever the stored scopes still say.
 */
export const effectiveScopes = (platform: Platform, scopes: readonly string[], features: readonly ConnectFeature[]) => {
  const allowed = neededScopes(platform, features)
  return scopes.filter((s) => allowed.includes(s))
}

/** Each connection's picked features. A connection made before they were recorded gets legacyFeatures(). */
export async function connectionFeatures(rows: readonly { connectionId: string; platform: Platform; scopes: string }[]) {
  const ids = rows.map((r) => r.connectionId)
  const picked = ids.length
    ? await db.select().from(socialConnectionFeature).where(inArray(socialConnectionFeature.connectionId, ids))
    : []
  return new Map(
    rows.map((r) => {
      const own = picked.filter((p) => p.connectionId === r.connectionId).map((p) => p.feature)
      const features = own.length ? own : legacyFeatures(r.platform, r.scopes.split(' '))
      return [r.connectionId, CONNECT_FEATURES.filter((f) => features.includes(f))] as const
    }),
  )
}

/** Each offered feature's state on a connection, from its picks and stored scopes, for the Accounts switches and the
 *  locked screens. `required`: every selection on the platform includes it, so it never switches off. `removable`:
 *  switching it off leaves at least one pick, since a connection with none reads as one from before the picker. */
export function accessOf(platform: Platform, picked: readonly ConnectFeature[], scopes: readonly string[]) {
  // Pages take their fixed pair: nothing to switch.
  if (FIXED[platform]) return []
  // A pick the platform no longer offers (a flag turned it off) has no switch and can't be asked for again.
  const offered = availableFeatures(platform)
  const kept = offered.filter((f) => picked.includes(f))
  return offered.map((feature) => {
    const granted = hasFeature(platform, feature, scopes)
    const chosen = kept.includes(feature)
    const state: AccessState = chosen ? (granted ? 'on' : 'declined') : granted ? 'off' : 'ask'
    const allow: AccessAllow =
      state === 'off' ? 'local' : state === 'on' || !comboAvailable(platform, [...new Set([...kept, feature])]) ? null : 'platform'
    const required = REQUIRED[platform] === feature
    return { feature, state, allow, required, removable: chosen && !required && kept.length > 1 }
  })
}

/** One connection's effectiveScopes: its stored scopes narrowed to the features its user picked. */
export async function grantedScopes(row: { connectionId: string; platform: Platform; scopes: string }) {
  const features = (await connectionFeatures([row])).get(row.connectionId) ?? []
  return effectiveScopes(row.platform, row.scopes.split(' '), features)
}

/** SQL: the connection's user picked `feature` last time. A connection from before the picker has no picks; its scopes
 *  alone decide, as legacyFeatures does. */
export const featureChosen = (feature: ConnectFeature) => {
  const picks = sql`SELECT 1 FROM ${socialConnectionFeature} WHERE ${socialConnectionFeature.connectionId} = ${socialConnection.id}`
  return sql`(EXISTS (${picks} AND ${socialConnectionFeature.feature} = ${feature}) OR NOT EXISTS (${picks}))`
}

/** SQL: the connection's grant covers viewing posts on its platform, and its user picked it. A brand sees an account's
 *  posts, covers and metrics only through such a connection, even when another brand's grant imported them. */
export const viewGranted = () =>
  sql.join(
    [
      sql`((CASE ${socialConnection.platform}`,
      ...(['tiktok', 'instagram', 'facebook'] as const).map(
        (p) =>
          sql`WHEN ${p} THEN (${sql.join(
            neededScopes(p, ['view']).map((s) => sql`instr(' ' || ${socialConnection.scopes} || ' ', ${` ${s} `}) > 0`),
            sql` AND `,
          )})`,
      ),
      sql`ELSE 0 END) AND ${featureChosen('view')})`,
    ],
    sql` `,
  )
