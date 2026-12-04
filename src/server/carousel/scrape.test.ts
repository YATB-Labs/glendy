import { describe, expect, it, vi } from 'vitest'
import { PlatformError } from '#/server/social/types'

vi.mock('#/server/publish/platforms', () => ({
  viewToken: async () => {
    throw new PlatformError('auth_invalid', { code: 'no_active_connection' })
  },
}))
const metaInstagramMedia = vi.fn()
vi.mock('#/server/social/meta', () => ({ metaInstagramMedia, metaPageVideoSource: vi.fn() }))

const { graphInstagramMedia } = await import('./scrape')

describe('graphInstagramMedia', () => {
  it('hands over to Apify when no connection was granted "View posts", instead of failing the scrape', async () => {
    expect(await graphInstagramMedia('a1' as never, '17900000000000001')).toBeNull()
    expect(metaInstagramMedia).not.toHaveBeenCalled()
  })
})
