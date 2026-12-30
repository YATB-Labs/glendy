import { beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations, migratedDb, migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle>, captured: vi.fn() }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))
vi.mock('#/server/posthog', async (original) => ({ ...(await original<object>()), captureUserEvent: harness.captured }))

const { completeWelcome, onboardingStatus, passConnectStep, saveWelcomeScreen } = await import('./onboarding-progress')

const ana = { userId: 'ana' }
const sql = (query: string) => harness.current.sqlite.exec(query)
const resume = async () => {
  const status = await onboardingStatus(ana)
  return status.finished ? 'finished' : status.resume
}
const saveProfile = (completedAt: number | null = null) => sql(`INSERT INTO profile (user_id, display_name, use_case, onboarding_completed_at) VALUES ('ana', 'Ana', 'creator', ${completedAt})`)
const saveBrand = () => sql(`INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'ana', 'Studio')`)
const verifyAgent = () =>
  sql(`
    INSERT INTO mcp_oauth_client (id, name, redirect_uris) VALUES ('c1', 'Claude', '[]');
    INSERT INTO mcp_oauth_grant (id, user_id, client_id, redirect_host, scope, resource, access_token_hash, access_expires_at, refresh_token_hash, refresh_expires_at, verified_at)
      VALUES ('g1', 'ana', 'c1', 'x.co', 'mcp', 'https://glendy.test/api/mcp', 'a', 1, 'r', 1, 1);
  `)

beforeEach(() => {
  harness.captured.mockClear()
  harness.current = migratedDrizzle()
  sql(`INSERT INTO user (id, name, email, email_verified) VALUES ('ana', 'Ana', 'ana@x.co', 1)`)
})

describe('onboardingStatus', () => {
  it('resumes on the first thing not finished, from the story to the first-session prompt', async () => {
    expect(await resume()).toBe('welcome')
    await completeWelcome(ana)
    expect(await resume()).toBe('you')
    saveProfile()
    expect(await resume()).toBe('brand')
    saveBrand()
    expect(await resume()).toBe('connect')
    expect(await passConnectStep(ana)).toEqual({ ok: true })
    expect(await resume()).toBe('agent')
    verifyAgent()
    expect(await resume()).toBe('start')
    sql(`UPDATE profile SET onboarding_completed_at = 1`)
    expect(await resume()).toBe('finished')
  })

  it('comes back to the story screen last seen, also after going back', async () => {
    expect(await onboardingStatus(ana)).toMatchObject({ welcomeScreen: null })
    for (const screen of ['scratch', 'posts'] as const) await saveWelcomeScreen(ana, { screen })
    expect(await onboardingStatus(ana)).toMatchObject({ resume: 'welcome', welcomeScreen: 'posts' })
  })

  it('starts the story over when the saved screen is gone', async () => {
    sql(`INSERT INTO onboarding_progress (user_id, welcome_screen) VALUES ('ana', 'removed')`)
    expect(await onboardingStatus(ana)).toMatchObject({ resume: 'welcome', welcomeScreen: null })
  })

  it('never sends someone who saved About you before back to the story', async () => {
    saveProfile()
    expect(await resume()).toBe('brand')
  })

  it('counts a connected account as past the connect step', async () => {
    saveProfile()
    saveBrand()
    sql(`
      INSERT INTO social_account (id, platform, platform_account_id) VALUES ('a1', 'tiktok', 'p1');
      INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at)
        VALUES ('s1', 'b1', 'a1', 'tiktok', 'active', '', 'ana', 1);
    `)
    expect(await resume()).toBe('agent')
  })

  it('has someone who finished and left their last team make a new one', async () => {
    saveProfile(1)
    expect(await resume()).toBe('brand')
  })
})

it('says whether someone who finished has an agent connected, and no longer once it is disconnected', async () => {
  saveProfile(1)
  saveBrand()
  expect(await onboardingStatus(ana)).toEqual({ finished: true, displayName: 'Ana', agentConnected: false })
  verifyAgent()
  expect(await onboardingStatus(ana)).toMatchObject({ agentConnected: true })
  sql(`UPDATE mcp_oauth_grant SET revoked_at = 1`)
  expect(await onboardingStatus(ana)).toMatchObject({ agentConnected: false })
})

it('sends welcome_finished once', async () => {
  await completeWelcome(ana)
  await completeWelcome(ana)
  expect(harness.captured.mock.calls).toEqual([['ana', { event: 'welcome_finished', properties: { outcome: 'completed' } }]])
})

it('keeps the connect step for someone without a brand', async () => {
  expect(await passConnectStep(ana)).toEqual({ ok: false, error: 'no_brand' })
})

it('migration 0102 moves only people partway through with a brand past the connect step', () => {
  const { db, pending } = migratedDb({ before: '0102' })
  db.exec(`
    INSERT INTO user (id, name, email) VALUES ('new', 'N', 'n@x.co'), ('you', 'Y', 'y@x.co'), ('partway', 'P', 'p@x.co'), ('done', 'D', 'd@x.co');
    INSERT INTO profile (user_id, display_name, use_case, onboarding_completed_at) VALUES ('you', 'Y', 'creator', NULL), ('partway', 'P', 'creator', NULL), ('done', 'D', 'creator', 5);
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'partway', 'P'), ('b2', 'done', 'D');
  `)
  applyMigrations(db, pending)
  expect(db.prepare(`SELECT user_id, welcome_completed_at, connect_passed_at > 0 AS passed FROM onboarding_progress`).all()).toEqual([{ user_id: 'partway', welcome_completed_at: null, passed: 1 }])
})
