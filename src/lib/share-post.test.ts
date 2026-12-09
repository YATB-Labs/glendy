import { describe, expect, it } from 'vitest'
import { postable } from './share-post'

const account = (over: Partial<Parameters<typeof postable>[0]> = {}) => ({
  platform: 'instagram' as const,
  blocked: null,
  kinds: ['image', 'video'] as const,
  maxItems: 20,
  ...over,
})

describe('postable', () => {
  it.each([
    ['an Instagram account takes a 4:5 carousel', account(), { count: 5, aspect: '4:5' as const }, null],
    ['an Instagram account takes a square carousel', account(), { count: 20, aspect: '1:1' as const }, null],
    ['an Instagram account can not take a 9:16 carousel', account(), { count: 5, aspect: '9:16' as const }, 'aspect'],
    ['a 9:16 photo is as wrong for Instagram as a carousel', account(), { count: 1, aspect: '9:16' as const }, 'aspect'],
    ['Facebook takes a 9:16 photo: it has no ratio rule', account({ platform: 'facebook', maxItems: 1 }), { count: 1, aspect: '9:16' as const }, null],
    ['a platform of one file can not take two slides', account({ platform: 'facebook', maxItems: 1 }), { count: 2, aspect: '4:5' as const }, 'no_carousel'],
    ['a platform of one file takes one slide', account({ platform: 'facebook', maxItems: 1 }), { count: 1, aspect: '4:5' as const }, null],
    ['Instagram can not take more slides than its limit', account({ maxItems: 10 }), { count: 11, aspect: '4:5' as const }, 'no_carousel'],
    ['a video-only platform takes no slides, even one', account({ platform: 'tiktok', kinds: ['video'], maxItems: 1 }), { count: 1, aspect: '9:16' as const }, 'no_carousel'],
    ['an account to reconnect says so before anything else', account({ blocked: 'needs_reauth' }), { count: 5, aspect: '9:16' as const }, 'needs_reauth'],
    ['an account without the posting permission says so', account({ blocked: 'missing_scope' }), { count: 5, aspect: '4:5' as const }, 'missing_scope'],
    ['a platform glendy has not been approved for says so', account({ platform: 'tiktok', blocked: 'unsupported', kinds: ['video'], maxItems: 1 }), { count: 5, aspect: '4:5' as const }, 'unsupported'],
  ])('%s', (_, target, carousel, reason) => {
    expect(postable(target, carousel)).toBe(reason)
  })
})
