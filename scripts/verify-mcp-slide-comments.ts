// Answers a creator's comments, on a slide and on the board as a whole, as their agent does, over JSON-RPC against a
// fresh local Worker (port 3156, VERIFY_PORT to change). Exits non-zero at the first failed check. Needs no paid API.
import { d1Rows } from './verify-harness.ts'
import { startMcpWorker } from './verify-mcp-worker.ts'

const expect = (ok: boolean, what: string, detail?: unknown) => {
  if (!ok) throw new Error(`FAIL ${what}${detail === undefined ? '' : `: ${JSON.stringify(detail).slice(0, 400)}`}`)
  console.log(`✓ ${what}`)
}
type Comment = { id: string; slideId: string | null; x: number | null; layerId: string | null; waiting: boolean; messages: { id: string; text: string; author: { kind: string; name?: string; clientName?: string } }[] }

const w = await startMcpWorker(process.env.VERIFY_PORT ?? '3156', 'sc')
try {
  await w.rpc(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-code', version: '1' } })
  const carouselId = ((await w.call('create_carousel', { title: 'Slide comments' })).carousel as { id: string }).id
  const slideId = ((await w.call('get_carousel', { carouselId })).slides as { id: string }[])[0].id
  const comments = async (all = {}) => (await w.call('list_slide_comments', { carouselId, ...all })).comments as Comment[]

  // The creator writes in the web app, so their comment goes in as the row the app saves.
  const commentId = crypto.randomUUID()
  d1Rows(`INSERT INTO carousel_comment (id, carousel_id, slide_id, x, y) VALUES ('${commentId}', '${carouselId}', '${slideId}', 0.5, 0.25)`)
  d1Rows(`INSERT INTO carousel_comment_message (id, comment_id, body, actor_via, actor_user_id) VALUES ('${commentId}', '${commentId}', 'Make the background blue', 'web', 'sc_u1')`)
  const [asked] = await comments()
  expect(asked.id === commentId && asked.slideId === slideId && asked.waiting && asked.messages[0].author.name === 'User 1', "the creator's comment is listed on its slide, waiting for the agent", asked)

  expect((await w.call('update_frame', { carouselId, frameId: asked.slideId!, background: '#1e3a8a' })).ok === true, "update_frame takes the comment's slideId")
  const [slide] = (await w.call('get_carousel', { carouselId })).slides as { background: string }[]
  expect(slide.background === '#1e3a8a', 'the slide is blue', slide)

  const replies = [{ commentId, messageId: crypto.randomUUID(), text: 'The background is blue now.' }]
  for (const attempt of ['reply', 'retried reply']) expect((await w.call('reply_to_slide_comments', { carouselId, replies })).ok === true, `the ${attempt} answers ok`)
  const [answered] = await comments()
  expect(answered.messages.length === 2 && answered.messages[1].text === replies[0].text, 'the reply landed once', answered.messages)
  expect(answered.messages[1].author.clientName === 'claude-code', "the reply is under the client's name", answered.messages[1])
  expect(!answered.waiting, 'the comment no longer waits')

  const edited = await w.call('edit_slide_comment', { carouselId, messageId: commentId, text: 'x' })
  const deleted = await w.call('delete_slide_comment', { carouselId, messageId: commentId })
  expect(edited.error === 'not_yours' && deleted.error === 'not_yours' && (await comments())[0].messages[0].text === 'Make the background blue', "the agent can't edit or delete the creator's message", { edited, deleted })

  const boardId = crypto.randomUUID()
  d1Rows(`INSERT INTO carousel_comment (id, carousel_id) VALUES ('${boardId}', '${carouselId}')`)
  d1Rows(`INSERT INTO carousel_comment_message (id, comment_id, body, actor_via, actor_user_id) VALUES ('${boardId}', '${boardId}', 'Warmer colors everywhere', 'web', 'sc_u1')`)
  const onBoard = async () => (await comments()).find((c) => c.id === boardId)
  const whole = await onBoard()
  expect(whole?.waiting === true && whole.slideId === null && whole.x === null && whole.layerId === null, 'a comment on the board as a whole waits too, with no slide and no place', whole)
  await w.call('reply_to_slide_comments', { carouselId, replies: [{ commentId: boardId, messageId: crypto.randomUUID(), text: 'All slides are warmer now.' }] })
  expect((await onBoard())?.waiting === false, 'a reply answers it')
  await w.call('resolve_slide_comment', { carouselId, commentId: boardId, resolved: true })
  expect(!(await onBoard()), 'it can be resolved')
  const question = crypto.randomUUID()
  await w.call('add_slide_comment', { carouselId, commentId: question, text: 'Which palette?' })
  expect((await comments()).find((c) => c.id === question)?.slideId === null, 'the agent comments on the board by leaving out the slide')
  const half = await w.call('add_slide_comment', { carouselId, commentId: crypto.randomUUID(), x: 0.5, y: 0.5, text: 'x' })
  expect(half.isError && half.error === 'invalid_input', 'a place without a slide is refused', half)

  const own = crypto.randomUUID()
  await w.call('add_slide_comment', { carouselId, commentId: own, slideId, x: 0.1, y: 0.9, text: 'Is this the right logo?' })
  await w.call('edit_slide_comment', { carouselId, messageId: own, text: 'Which logo?' })
  const mine = (await comments()).find((c) => c.id === own)
  expect(mine?.messages[0].text === 'Which logo?' && !mine.waiting, "the agent's own comment is added and edited, and does not wait", mine)
  await w.call('resolve_slide_comment', { carouselId, commentId: own, resolved: true })
  expect(!(await comments()).some((c) => c.id === own) && (await comments({ includeResolved: true })).some((c) => c.id === own), 'a resolved comment is listed only with includeResolved')
  await w.call('resolve_slide_comment', { carouselId, commentId: own, resolved: false })
  expect((await comments()).some((c) => c.id === own), 'reopening it lists it again')
  await w.call('delete_slide_comment', { carouselId, messageId: own })
  expect((await comments({ includeResolved: true })).every((c) => c.id !== own), 'the agent deletes its own comment')

  const refused = await Promise.all(
    Object.entries({
      list_slide_comments: {},
      add_slide_comment: { commentId: crypto.randomUUID(), slideId, x: 0, y: 0, text: 'x' },
      reply_to_slide_comments: { replies: [{ ...replies[0], messageId: crypto.randomUUID() }] },
      edit_slide_comment: { messageId: replies[0].messageId, text: 'x' },
      delete_slide_comment: { messageId: replies[0].messageId },
      resolve_slide_comment: { commentId, resolved: true },
    }).map(([name, args]) => w.call(name, { carouselId, ...args }, 2)),
  )
  expect(refused.every((r) => r.isError && r.error === 'not_found'), "another user's token gets not_found from every tool", refused)
  console.log('PASS: verify-mcp-slide-comments')
} finally {
  w.stop()
}
