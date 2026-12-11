import { describe, expect, it } from 'vitest'
import { postable } from './share-post'

const account = (over: Partial<Parameters<typeof postable>[0]> = {}) => ({ platform: 'instagram' as const, blocked: null, ...over })

describe('postable', () => {
  it.each([
    ['an Instagram account takes a 4:5 carousel', account(), { count: 5, aspect: '4:5' as const }, null],
    ['an Instagram account takes a square carousel', account(), { count: 20, aspect: '1:1' as const }, null],
    ['an Instagram account can not take a 9:16 carousel', account(), { count: 5, aspect: '9:16' as const }, 'bad_aspect_ratio'],
    ['a 9:16 photo is as wrong for Instagram as a carousel', account(), { count: 1, aspect: '9:16' as const }, 'bad_aspect_ratio'],
    ['Facebook takes a 9:16 carousel: it has no ratio rule', account({ platform: 'facebook' }), { count: 5, aspect: '9:16' as const }, null],
    ['Instagram can not take more slides than its limit', account(), { count: 21, aspect: '4:5' as const }, 'too_many_files'],
    ['TikTok takes 35 slides as a photo post', account({ platform: 'tiktok' }), { count: 35, aspect: '9:16' as const }, null],
    ['no slides picked blocks no account', account(), { count: 0, aspect: '9:16' as const }, null],
    ['an account to reconnect says so before anything else', account({ blocked: 'needs_reauth' }), { count: 5, aspect: '9:16' as const }, 'needs_reauth'],
    ['an account without the posting permission says so', account({ blocked: 'missing_scope' }), { count: 5, aspect: '4:5' as const }, 'missing_scope'],
    ['a platform glendy has not been approved for says so', account({ platform: 'tiktok', blocked: 'unsupported' }), { count: 5, aspect: '4:5' as const }, 'unsupported'],
  ])('%s', (_, target, carousel, reason) => {
    expect(postable(target, carousel)).toBe(reason)
  })
})
