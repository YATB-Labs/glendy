import type { AddressInfo } from 'node:net'
import { env } from 'cloudflare:workers'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startFakeMeta } from '../../../scripts/fake-meta'
import { META_SCOPES, metaAuthorizeUrl, metaExchangeCode, metaInstagramAccounts, metaPages } from './meta'

const server = await startFakeMeta(0)
const origin = `http://localhost:${(server.address() as AddressInfo).port}`
const redirectUri = 'http://localhost/callback'

beforeAll(() => {
  Object.assign(env, {
    META_AUTH_ORIGIN: origin,
    META_GRAPH_ORIGIN: origin,
    META_APP_ID: 'app',
    META_APP_SECRET: 'secret',
    META_INSTAGRAM_CONFIG_ID: 'fake-instagram-config',
    META_PAGES_CONFIG_ID: 'fake-pages-config',
  })
})
afterAll(() => {
  server.close()
})

async function tokenFor(shared: Record<string, string[]>) {
  const decide = new URL('/__fake/decide', origin)
  decide.search = new URLSearchParams({ redirect_uri: redirectUri, state: 's' }).toString()
  for (const [kind, keys] of Object.entries(shared)) for (const key of keys) decide.searchParams.append(kind, key)
  const location = (await fetch(decide, { redirect: 'manual' })).headers.get('location') ?? ''
  const code = new URL(location).searchParams.get('code') ?? ''
  return (await metaExchangeCode('instagram')(code, redirectUri)).tokens.accessToken
}

describe('metaAuthorizeUrl', () => {
  it("asks for each card's own configuration", () => {
    expect(metaAuthorizeUrl('instagram', 's', redirectUri).searchParams.get('config_id')).toBe('fake-instagram-config')
    expect(metaAuthorizeUrl('facebook', 's', redirectUri).searchParams.get('config_id')).toBe('fake-pages-config')
  })
})

describe('metaExchangeCode', () => {
  it('returns a system user token with no expiry and no refresh token, and the configuration scopes', async () => {
    const decide = new URL('/__fake/decide', origin)
    decide.search = new URLSearchParams({ redirect_uri: redirectUri, state: 's', instagram: 'studio' }).toString()
    const code = new URL((await fetch(decide, { redirect: 'manual' })).headers.get('location') ?? '').searchParams.get('code') ?? ''
    const grant = await metaExchangeCode('instagram')(code, redirectUri)
    expect(grant).toMatchObject({ tokens: { accessExpiresAt: null, refreshToken: null }, scopes: [...META_SCOPES.instagram] })
    await expect(metaExchangeCode('instagram')(code, redirectUri)).rejects.toMatchObject({ kind: 'bad_response' })
  })
})

describe('metaInstagramAccounts', () => {
  it('lists every shared account and keeps 17-digit ids exact', async () => {
    const accounts = await metaInstagramAccounts(await tokenFor({ instagram: ['studio', 'makes'] }))
    expect(accounts.map((a) => a.platformAccountId)).toEqual(['17841400123456789', '17841400123456790'])
    expect(accounts[0]).toEqual({
      platformAccountId: '17841400123456789',
      appUserId: null,
      handle: 'dana.studio',
      displayName: 'Dana Studio',
      avatarUrl: null,
      bio: 'Studio vlogs',
      profileUrl: 'https://www.instagram.com/dana.studio/',
      isVerified: null,
      followerCount: 12_300,
      followingCount: 210,
      likesCount: null,
      postCount: 84,
    })
  })

  it('maps an invalid token to auth_invalid', async () => {
    await expect(metaInstagramAccounts('EAAbogus')).rejects.toMatchObject({ kind: 'auth_invalid', detail: { code: 190 } })
  })
})

describe('metaPages', () => {
  it('lists the shared Pages', async () => {
    expect(await metaPages(await tokenFor({ page: ['bakery'] }))).toEqual([
      {
        platformAccountId: '61550000000001',
        appUserId: null,
        handle: null,
        displayName: "Dana's Bakery",
        avatarUrl: null,
        bio: 'Fresh bread daily',
        profileUrl: 'https://www.facebook.com/danasbakery',
        isVerified: null,
        followerCount: 5_400,
        followingCount: null,
        likesCount: 5_100,
        postCount: null,
      },
    ])
  })

  it('returns nothing when no Page was shared', async () => {
    expect(await metaPages(await tokenFor({ instagram: ['studio'] }))).toEqual([])
  })
})
