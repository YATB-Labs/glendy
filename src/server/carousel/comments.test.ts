import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BOARD_ID } from '#/lib/carousel-doc'
import { isWaiting } from '#/lib/slide-comments'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))
vi.mock('./processor', () => ({ processorFetch: () => Promise.reject(new Error('the container is not used here')) }))

const { applyCarouselOps, createScratchCarousel, getCarousel } = await import('./carousels')
const { addSlideComment, addSlideCommentInput, deleteSlideComment, editSlideComment, listSlideComments, replyToSlideComments, resolveSlideComment } = await import('./comments')

const dana = { userId: 'u1' }
const eve = { userId: 'u2' }
const claude = { userId: 'u1', via: 'mcp' as const, client: { name: 'claude-code' } }
const uuid = () => crypto.randomUUID()

let carouselId: string
let slideId: string
let revision: number

const scratch = async (actor: typeof dana, brandId: string) => {
  const made = await createScratchCarousel(actor, { brandId, requestId: uuid() })
  const read = made.ok ? await getCarousel(actor, { carouselId: made.carousel.id }) : made
  if (!read.ok || !read.doc) throw new Error('no carousel')
  return { carouselId: read.carousel.id, revision: read.carousel.revision, slideId: read.doc.slides[0].id }
}
const list = async (actor = dana, all = {}) => {
  const result = await listSlideComments(actor, { carouselId, ...all })
  if (!result.ok) throw new Error(result.error)
  return result.comments
}
const add = async (text = 'Make it bigger', actor: Parameters<typeof addSlideComment>[0] = dana) => {
  const commentId = uuid()
  expect(await addSlideComment(actor, { carouselId, commentId, slideId, x: 0.5, y: 0.25, text })).toEqual({ ok: true, commentId })
  return commentId
}
const reply = (actor: Parameters<typeof replyToSlideComments>[0], commentId: string, text: string, messageId = uuid()) =>
  replyToSlideComments(actor, { carouselId, replies: [{ commentId, messageId, text }] })

beforeEach(async () => {
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    insert into user (id, name, email, email_verified) values ('u1','Dana','d@x.com',1), ('u2','Eve','e@x.com',1);
    insert into brand (id, owner_user_id, name) values ('b1','u1','Dana'), ('b2','u2','Eve');
  `)
  ;({ carouselId, slideId, revision } = await scratch(dana, 'b1'))
})

describe('slide comments', () => {
  it('goes back and forth between the creator and their agent, and only waits while the creator spoke last', async () => {
    const commentId = await add()
    expect(isWaiting((await list())[0])).toBe(true)
    await reply(claude, commentId, 'Done, it is 20% bigger.')
    expect(isWaiting((await list())[0])).toBe(false)
    await reply(dana, commentId, 'A bit more')
    const [comment] = await list()
    expect(isWaiting(comment)).toBe(true)
    expect(comment).toMatchObject({ id: commentId, slideId, slideNumber: 1, number: 1, x: 0.5, y: 0.25, resolvedAt: null })
    expect(comment.messages.map(({ text, author }) => [text, author])).toEqual([
      ['Make it bigger', { kind: 'user', name: 'Dana' }],
      ['Done, it is 20% bigger.', { kind: 'mcp', clientName: 'claude-code' }],
      ['A bit more', { kind: 'user', name: 'Dana' }],
    ])
  })

  it('takes a comment on the board as a whole, which has no slide and no place, beside the pinned ones', async () => {
    const pinned = await add()
    const commentId = uuid()
    const input = { carouselId, commentId, text: 'Warmer colors everywhere' }
    expect(await addSlideComment(dana, input)).toEqual({ ok: true, commentId })
    expect(await addSlideComment(dana, input)).toEqual({ ok: true, commentId })
    const nowhere = { slideId: null, slideNumber: null, x: null, y: null, layerId: null }
    expect(await list()).toMatchObject([{ id: pinned, slideId, number: 1 }, { id: commentId, number: 1, ...nowhere }])
    await reply(claude, commentId, 'Done on all three slides.')
    const [, comment] = await list()
    expect([isWaiting(comment), comment.messages.length]).toEqual([false, 2])
    expect(await resolveSlideComment(dana, { carouselId, commentId, resolved: true })).toEqual({ ok: true })
    expect((await list()).map((c) => c.id)).toEqual([pinned])
    expect(await deleteSlideComment(dana, { carouselId, messageId: commentId })).toEqual({ ok: true })
    expect((await list(dana, { includeResolved: true })).map((c) => c.id)).toEqual([pinned])
  })

  it.each([
    ['a slide without a point', { slideId: 's' }],
    ['a slide with half a point', { slideId: 's', x: 0.5 }],
    ['a point without a slide', { x: 0.5, y: 0.5 }],
    ['a layer without a slide', { layerId: 'l' }],
    ['a point off the slide', { slideId: 's', x: 1.1, y: 0 }],
  ])('refuses %s, in the input and in the database', (_, spot) => {
    expect(addSlideCommentInput.safeParse({ carouselId, commentId: uuid(), text: 'x', ...spot }).success).toBe(false)
    const { slideId: slide = null, x = null, y = null, layerId = null } = spot as { slideId?: string; x?: number; y?: number; layerId?: string }
    expect(() => harness.current.sqlite.prepare('INSERT INTO carousel_comment (id, carousel_id, slide_id, x, y, layer_id) VALUES (?, ?, ?, ?, ?, ?)').run(uuid(), carouselId, slide, x, y, layerId)).toThrow('carousel_comment_position')
  })

  it('makes one comment and one reply when a write is retried', async () => {
    const commentId = uuid()
    const input = { carouselId, commentId, slideId, x: 0, y: 1, text: 'Once' }
    expect(await addSlideComment(dana, input)).toEqual(await addSlideComment(dana, input))
    const messageId = uuid()
    expect(await reply(claude, commentId, 'Yes', messageId)).toEqual(await reply(claude, commentId, 'Yes', messageId))
    expect((await list()).map((c) => c.messages.map((m) => m.text))).toEqual([['Once', 'Yes']])
  })

  it('takes comments on slides only, not on the loose board or a slide that is not there', async () => {
    for (const on of [BOARD_ID, 'sl_missing']) {
      expect(await addSlideComment(dana, { carouselId, commentId: uuid(), slideId: on, x: 0.5, y: 0.5, text: 'Hi' })).toEqual({ ok: false, error: 'slide_not_found' })
    }
    expect(await list()).toEqual([])
  })

  it('hides resolved comments, keeps the numbers of the others, and can reopen', async () => {
    const first = await add('One')
    await add('Two')
    await resolveSlideComment(dana, { carouselId, commentId: first, resolved: true })
    expect((await list()).map((c) => [c.messages[0].text, c.number])).toEqual([['Two', 2]])
    expect(await list(dana, { includeResolved: true })).toHaveLength(2)
    await resolveSlideComment(dana, { carouselId, commentId: first, resolved: false })
    expect(await list()).toHaveLength(2)
  })

  it('hides the comments of a deleted slide unless asked', async () => {
    await add()
    expect(await applyCarouselOps(dana, { carouselId, batchId: uuid(), baseRevision: revision, ops: [{ op: 'slot.add' }, { op: 'slide.remove', slideId }] })).toMatchObject({ ok: true })
    expect(await list()).toEqual([])
    expect(await list(dana, { includeDeletedSlides: true })).toMatchObject([{ slideNumber: null }])
  })

  it('lets each side edit and delete only its own words', async () => {
    const commentId = await add()
    const messageId = uuid()
    await reply(claude, commentId, 'Done', messageId)
    expect(await editSlideComment(claude, { carouselId, messageId: commentId, text: 'x' })).toMatchObject({ error: 'not_yours' })
    expect(await deleteSlideComment(claude, { carouselId, messageId: commentId })).toMatchObject({ error: 'not_yours' })
    expect(await editSlideComment(dana, { carouselId, messageId, text: 'x' })).toMatchObject({ error: 'not_yours' })
    expect(await editSlideComment(dana, { carouselId, messageId: commentId, text: ' Bigger ' })).toEqual({ ok: true })
    expect((await list())[0].messages[0].text).toBe('Bigger')
    // The first message takes its thread along, and a second delete is fine.
    expect(await deleteSlideComment(dana, { carouselId, messageId: commentId })).toEqual({ ok: true })
    expect(await deleteSlideComment(dana, { carouselId, messageId: commentId })).toEqual({ ok: true })
    expect(await list()).toEqual([])
    expect(harness.current.sqlite.prepare('select count(*) n from carousel_comment_message').get()).toEqual({ n: 0 })
  })

  it("does not let an agent delete the creator's replies along with its own comment", async () => {
    const commentId = await add('Is this the right logo?', claude)
    await reply(dana, commentId, 'Yes')
    expect(await deleteSlideComment(claude, { carouselId, messageId: commentId })).toMatchObject({ error: 'not_yours' })
  })

  it('replies to many comments at once, or to none when one is missing', async () => {
    const ids = await Promise.all(Array.from({ length: 20 }, (_, i) => add(`${i}`)))
    const replies = ids.map((commentId) => ({ commentId, messageId: uuid(), text: 'Done' }))
    expect(await replyToSlideComments(claude, { carouselId, replies: [...replies.slice(1), { commentId: 'gone', messageId: uuid(), text: 'Done' }] })).toEqual({
      ok: false,
      error: 'comment_not_found',
      commentIds: ['gone'],
    })
    expect((await list()).every((c) => c.messages.length === 1)).toBe(true)
    expect(await replyToSlideComments(claude, { carouselId, replies })).toMatchObject({ ok: true })
    expect((await list()).every((c) => c.messages.length === 2)).toBe(true)
  })

  it('refuses a message id used for another message instead of losing the words', async () => {
    const [a, b] = [await add('A'), await add('B')]
    const messageId = uuid()
    const both = [a, b].map((commentId) => ({ commentId, messageId, text: 'Done' }))
    expect(await replyToSlideComments(claude, { carouselId, replies: both })).toEqual({ ok: false, error: 'id_taken' })
    expect(await reply(claude, a, 'Done', messageId)).toMatchObject({ ok: true })
    expect(await reply(claude, b, 'Done', messageId)).toEqual({ ok: false, error: 'id_taken' })
    expect(await reply(claude, b, 'Done', b)).toEqual({ ok: false, error: 'id_taken' })
    expect(await addSlideComment(dana, { carouselId, commentId: messageId, slideId, x: 0, y: 0, text: 'C' })).toEqual({ ok: false, error: 'id_taken' })
    expect((await list()).map((c) => c.messages.length)).toEqual([2, 1])
  })

  it('is closed to everyone else', async () => {
    const commentId = await add()
    const at = { carouselId, commentId, messageId: commentId, text: 'x' }
    expect(await listSlideComments(eve, at)).toEqual({ ok: false, error: 'not_found' })
    expect(await addSlideComment(eve, { ...at, slideId, x: 0, y: 0 })).toEqual({ ok: false, error: 'not_found' })
    expect(await reply(eve, commentId, 'x')).toEqual({ ok: false, error: 'not_found' })
    expect(await editSlideComment(eve, at)).toEqual({ ok: false, error: 'not_found' })
    expect(await deleteSlideComment(eve, at)).toEqual({ ok: false, error: 'not_found' })
    expect(await resolveSlideComment(eve, { ...at, resolved: true })).toEqual({ ok: false, error: 'not_found' })
    // Nor can Eve reach it through a carousel of their own.
    const own = await scratch(eve, 'b2')
    const through = { ...at, carouselId: own.carouselId }
    expect(await addSlideComment(eve, { ...through, slideId: own.slideId, x: 0, y: 0 })).toEqual({ ok: false, error: 'id_taken' })
    expect(await replyToSlideComments(eve, { carouselId: own.carouselId, replies: [{ commentId, messageId: uuid(), text: 'x' }] })).toMatchObject({ error: 'comment_not_found' })
    expect(await editSlideComment(eve, through)).toMatchObject({ error: 'comment_not_found' })
    await deleteSlideComment(eve, through)
    expect(await resolveSlideComment(eve, { ...through, resolved: true })).toMatchObject({ error: 'comment_not_found' })
    expect((await list()).map((c) => c.messages.map((m) => m.text))).toEqual([['Make it bigger']])
  })
})
