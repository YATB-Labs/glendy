import { describe, expect, it } from 'vitest'
import type { PublishTarget } from '#/server/publish/jobs'
import type { PostDetail } from '#/server/publish/posts'
import { choicesFor, composerReducer, emptyComposer, fromPost, mediaFacts, postTargets, shownTab, type ComposerAction, type ComposerState, type Item } from './composer-state'

const target = (accountId: string, platform: PublishTarget['platform'], blocked: PublishTarget['blocked'] = null) => ({ accountId, platform, blocked }) as PublishTarget
const targets = [target('ig', 'instagram'), target('fb', 'facebook'), target('tt', 'tiktok'), target('old', 'instagram', 'needs_reauth')]

const photo = (key: string, width = 1080, height = 1350): Item => ({
  key,
  kind: 'image',
  file: null,
  previewUrl: null,
  facts: { kind: 'image', sizeBytes: 1000, durationMs: null, width, height },
  progress: 1,
  mediaId: `m-${key}`,
  failed: null,
  crops: {},
})
const video = (key: string, durationMs = 20_000): Item => ({ ...photo(key), kind: 'video', facts: { kind: 'video', sizeBytes: 1000, durationMs, width: 1080, height: 1920 } })

const run = (...actions: ComposerAction[]) => actions.reduce(composerReducer, emptyComposer())
/** Each account: its format, or why it is greyed, and whether it posts. */
const chips = (state: ComposerState) =>
  Object.fromEntries(choicesFor(targets, state, mediaFacts(state)).map((c) => [c.target.accountId, `${c.format ?? c.block} ${c.active ? 'on' : 'off'}`]))

describe('the composer', () => {
  it('greys out an account whose platform is still reviewing the app and never picks it', () => {
    const review = [target('ig', 'instagram'), target('tt', 'tiktok', 'pending_review')]
    const state = run({ type: 'add', items: [photo('a')] })
    expect(choicesFor(review, state, mediaFacts(state)).map((c) => [c.target.accountId, c.block, c.active])).toEqual([
      ['ig', null, true],
      ['tt', 'pending_review', false],
    ])
  })

  it('names what each account gets for photos, a video, and a mix', () => {
    expect(chips(run({ type: 'add', items: [photo('a')] }))).toEqual({ ig: 'photo on', fb: 'photo on', tt: 'photo_post on', old: 'needs_reauth off' })
    expect(chips(run({ type: 'add', items: [photo('a'), photo('b')] }))).toEqual({ ig: 'carousel on', fb: 'multi_photo on', tt: 'photo_post on', old: 'needs_reauth off' })
    expect(chips(run({ type: 'add', items: [video('v')] }))).toEqual({ ig: 'reel on', fb: 'reel on', tt: 'video on', old: 'needs_reauth off' })
    expect(chips(run({ type: 'add', items: [photo('a'), video('v')] }))).toEqual({ ig: 'carousel on', fb: 'unsupported_media off', tt: 'unsupported_media off', old: 'needs_reauth off' })
  })

  it('greys out an account that cannot take the files and keeps its pick, caption and settings until they can', () => {
    const custom = run(
      { type: 'add', items: [photo('a'), photo('b')] },
      { type: 'accountCaption', accountId: 'fb', caption: 'For the Page' },
      { type: 'settings', accountId: 'tt', settings: { privacyLevel: 'SELF_ONLY' } },
      { type: 'tab', tab: 'fb' },
    )
    const withVideo = composerReducer(custom, { type: 'add', items: [video('v')] })
    const greyed = choicesFor(targets, withVideo, mediaFacts(withVideo))
    expect(greyed.filter((c) => c.active).map((c) => c.target.accountId)).toEqual(['ig'])
    expect(withVideo.off).toEqual([])
    expect(shownTab(withVideo, greyed)).toBe('all')

    const back = composerReducer(withVideo, { type: 'remove', key: 'v' })
    const restored = choicesFor(targets, back, mediaFacts(back))
    expect(restored.filter((c) => c.active).map((c) => c.target.accountId)).toEqual(['ig', 'fb', 'tt'])
    expect(shownTab(back, restored)).toBe('fb')
    expect(postTargets(restored, { ig: 'j1', fb: 'j2', tt: 'j3' })).toEqual([
      { accountId: 'ig', jobId: 'j1', settings: {} },
      { accountId: 'fb', jobId: 'j2', caption: 'For the Page', settings: {} },
      { accountId: 'tt', jobId: 'j3', settings: { privacyLevel: 'SELF_ONLY' } },
    ])
  })

  it('uses the shared caption for every account without its own, and Use shared drops the override', () => {
    const state = run({ type: 'add', items: [photo('a')] }, { type: 'caption', caption: 'Shared' }, { type: 'accountCaption', accountId: 'ig', caption: 'Mine' }, { type: 'caption', caption: 'Shared, edited' })
    const caption = (s: ComposerState) => Object.fromEntries(choicesFor(targets, s, mediaFacts(s)).map((c) => [c.target.accountId, `${c.caption}${c.customized ? ' *' : ''}`]))
    expect(caption(state)).toMatchObject({ ig: 'Mine *', fb: 'Shared, edited', tt: 'Shared, edited' })
    expect(caption(composerReducer(state, { type: 'accountCaption', accountId: 'ig', caption: undefined }))).toMatchObject({ ig: 'Shared, edited' })
  })

  it('says what an account needs: TikTok its settings, any account a caption within its limit', () => {
    const state = run({ type: 'add', items: [video('v')] }, { type: 'accountCaption', accountId: 'ig', caption: 'x'.repeat(2201) })
    const needs = (s: ComposerState) => Object.fromEntries(choicesFor(targets, s, mediaFacts(s)).map((c) => [c.target.accountId, c.needs]))
    expect(needs(state)).toEqual({ ig: 'caption_too_long', fb: null, tt: 'settings', old: null })
    expect(needs(composerReducer(state, { type: 'settings', accountId: 'tt', settings: {} }))).toMatchObject({ tt: null })
  })

  it("gives a single video's accounts the shared cover or their own, TikTok only a frame, and a trial to Instagram", () => {
    const frame = { kind: 'frame', ms: 1200 } as const
    const image = { kind: 'image', mediaId: 'm-cover' } as const
    const state = run(
      { type: 'add', items: [video('v')] },
      { type: 'cover', cover: image },
      { type: 'accountCover', accountId: 'fb', cover: frame },
      { type: 'trial', accountId: 'ig', trial: { shareIfGood: false } },
      { type: 'settings', accountId: 'tt', settings: { kind: 'video' } },
    )
    const choices = choicesFor(targets, state, mediaFacts(state))
    expect(Object.fromEntries(choices.map((c) => [c.target.accountId, [c.cover, c.trial, c.customized]]))).toEqual({
      ig: [image, { shareIfGood: false }, true],
      fb: [frame, null, true],
      // A shared image leaves TikTok on its first frame.
      tt: [null, null, false],
      old: [image, null, false],
    })
    expect(postTargets(choices, { ig: 'j1', fb: 'j2', tt: 'j3' }, { 1200: 'm-jpeg' }).map((t) => t.settings)).toEqual([
      { cover: image, trial: { shareIfGood: false } },
      { cover: { kind: 'image', mediaId: 'm-jpeg' } },
      { kind: 'video' },
    ])
    // A frame whose JPEG could not be cut leaves Facebook on its default cover.
    expect(postTargets(choices, { ig: 'j1', fb: 'j2', tt: 'j3' })[1].settings).toEqual({})
    // TikTok's own frame; Use shared drops Facebook's; a frame past the end of the video is no cover.
    const next = run(
      { type: 'add', items: [video('v', 1000)] },
      { type: 'cover', cover: frame },
      { type: 'accountCover', accountId: 'tt', cover: { kind: 'frame', ms: 500 } },
    )
    expect(choicesFor(targets, next, mediaFacts(next)).map((c) => c.cover)).toEqual([null, null, { kind: 'frame', ms: 500 }, null])
    // Neither applies to photos.
    const photos = composerReducer(composerReducer(state, { type: 'remove', key: 'v' }), { type: 'add', items: [photo('a')] })
    expect(choicesFor(targets, photos, mediaFacts(photos)).map((c) => [c.cover, c.trial])).toEqual(targets.map(() => [null, null]))
  })

  it('sends YouTube its settings and the cover as a JPEG, once the form is complete and the caption fits', () => {
    const youtube = [target('yt', 'youtube')]
    const settings = { title: 'A Short', privacyStatus: 'public', madeForKids: false }
    const state = run({ type: 'add', items: [video('v')] }, { type: 'cover', cover: { kind: 'frame', ms: 1200 } })
    const choice = (s: ComposerState) => choicesFor(youtube, s, mediaFacts(s))
    expect(choice(state)[0]).toMatchObject({ format: 'short', needs: 'settings' })
    const ready = composerReducer(state, { type: 'settings', accountId: 'yt', settings })
    expect(choice(composerReducer(ready, { type: 'caption', caption: 'I <3 this' }))[0].needs).toBe('angle_brackets')
    expect(choice(ready)[0].needs).toBeNull()
    expect(postTargets(choice(ready), { yt: 'j1' }, { 1200: 'm-jpeg' })[0].settings).toEqual({ ...settings, cover: { kind: 'image', mediaId: 'm-jpeg' } })
    // Without a JPEG the Short keeps YouTube's own thumbnail.
    expect(postTargets(choice(ready), { yt: 'j1' })[0].settings).toEqual(settings)
  })

  it('crops carousel photos to the shape, and a lone photo only when Instagram would refuse it', () => {
    const tall = photo('t', 1080, 1920)
    const facts = (s: ComposerState) => mediaFacts(s).map((f) => `${f.width}x${f.height}`)
    expect(facts(run({ type: 'add', items: [photo('a', 1440, 1080), tall, video('v')] }, { type: 'shape', shape: '1:1' }))).toEqual(['1080x1080', '1080x1080', '1080x1920'])
    expect(facts(run({ type: 'add', items: [photo('a', 1440, 1080)] }))).toEqual(['1440x1080'])
    // A 9:16 photo gets the crop fix, so Instagram takes it.
    const lone = run({ type: 'add', items: [tall] })
    expect([facts(lone), chips(lone).ig]).toEqual([['1080x1350'], 'photo on'])
  })

  it('reorders, turns accounts off, and caps the move at the ends', () => {
    const state = run({ type: 'add', items: [photo('a'), photo('b'), photo('c')] }, { type: 'move', key: 'c', to: 0 }, { type: 'move', key: 'a', to: 9 }, { type: 'toggle', accountId: 'fb' })
    expect(state.items.map((i) => i.key)).toEqual(['c', 'b', 'a'])
    expect(chips(state).fb).toBe('multi_photo off')
    expect(chips(composerReducer(state, { type: 'toggle', accountId: 'fb' })).fb).toBe('multi_photo on')
  })

  it('refuses more files than a platform takes, per platform', () => {
    const many = run({ type: 'add', items: Array.from({ length: 21 }, (_, i) => photo(String(i))) })
    expect(chips(many)).toMatchObject({ ig: 'too_many_files off', fb: 'too_many_files off', tt: 'photo_post on' })
  })

  it('starts a Post again at the shape its photos were cropped to', () => {
    const post = (...sizes: [Item['kind'], number, number][]) =>
      ({ caption: '', accounts: [], media: sizes.map(([kind, width, height], i) => ({ id: `m${i}`, kind, sizeBytes: 1, durationMs: null, width, height })) }) as unknown as PostDetail
    expect(fromPost(post(['image', 1080, 1080], ['image', 1080, 1080])).shape).toBe('1:1')
    expect(fromPost(post(['video', 1080, 1920], ['image', 1080, 1080])).shape).toBe('1:1')
    expect(fromPost(post(['image', 1080, 1350], ['image', 1080, 1350])).shape).toBe('4:5')
    expect(fromPost(post(['video', 1080, 1080])).shape).toBe('4:5')
  })
})
