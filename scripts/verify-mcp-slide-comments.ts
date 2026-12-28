// Answers a creator's comments, on a slide and on the board as a whole, as their agent does, over JSON-RPC against a
// fresh local Worker (port 3156, VERIFY_PORT to change), and opens the files on them: a video through the real ffmpeg
// container (Docker must run). Exits non-zero at the first failed check. Needs no paid API.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { d1Rows, until } from './verify-harness.ts'
import { startMcpWorker } from './verify-mcp-worker.ts'

const expect = (ok: boolean, what: string, detail?: unknown) => {
  if (!ok) throw new Error(`FAIL ${what}${detail === undefined ? '' : `: ${JSON.stringify(detail).slice(0, 400)}`}`)
  console.log(`✓ ${what}`)
}
type Comment = { id: string; slideId: string | null; x: number | null; layerId: string | null; waiting: boolean; messages: { id: string; text: string; attachments: { uploadId: string; fileName: string }[]; author: { kind: string; name?: string; clientName?: string } }[] }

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

  const picture = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64')
  const dir = mkdtempSync(join(tmpdir(), 'glendy-verify-'))
  const local = { picture: join(dir, 'option a.png'), notes: join(dir, 'notes.txt') }
  writeFileSync(local.picture, picture)
  writeFileSync(local.notes, 'Three options')
  const asks = await w.call('request_slide_comment_attachments', { carouselId, files: [{ fileName: local.picture, contentType: 'image/png', sizeBytes: picture.length }, { fileName: local.notes, contentType: 'text/plain', sizeBytes: 13 }] })
  const slots = asks.uploads as { uploadId: string; uploadCommand: string }[]
  const uploadIds = slots.map((s) => s.uploadId)
  const withFiles = { carouselId, replies: [{ commentId: question, messageId: crypto.randomUUID(), text: 'Which of these?', uploadIds }] }
  execFileSync('sh', ['-c', slots[0].uploadCommand])
  const early = await w.call('reply_to_slide_comments', withFiles)
  expect(early.error === 'not_uploaded' && String(early.uploadIds) === uploadIds[1], 'a reply waits for all of its files, and names the one that is missing', early)
  execFileSync('sh', ['-c', slots[1].uploadCommand])
  expect((await w.call('reply_to_slide_comments', withFiles)).ok === true, 'with both here it is sent')
  const files = (await comments()).find((c) => c.id === question)!.messages[1].attachments
  expect(files.map((f) => f.fileName).join() === 'option a.png,notes.txt', 'the list names the files of the message', files)
  const opened = await w.call('get_upload_file', { uploadId: uploadIds[0] })
  expect(opened.images.length === 1 && Buffer.from(await (await fetch(String(opened.url))).arrayBuffer()).equals(picture), 'a picture comes back as an image, and its url serves the original without a session')
  const notes = await w.call('get_upload_file', { uploadId: uploadIds[1] })
  expect(notes.images.length === 0 && (await (await fetch(String(notes.url))).text()) === 'Three options', 'any other file has its url')
  expect((await fetch(String(notes.url).split('?')[0])).status === 404, 'and nothing without the signature')

  const clip = 'scripts/fixtures/talking.mp4'
  const [video] = (await w.call('request_slide_comment_attachments', { carouselId, files: [{ fileName: clip, contentType: 'video/mp4', sizeBytes: readFileSync(clip).length }] })).uploads as typeof slots
  execFileSync('sh', ['-c', video.uploadCommand])
  // An upload that is there already goes on another message as it is.
  await w.call('reply_to_slide_comments', { carouselId, replies: [{ commentId: question, messageId: crypto.randomUUID(), text: 'The take, and the palette again', uploadIds: [video.uploadId, uploadIds[0]] }] })
  expect((await comments()).find((c) => c.id === question)!.messages[2].attachments.map((f) => f.fileName).join() === 'talking.mp4,option a.png', 'a reply takes a new video and an upload that is there already')
  const watched = await until('the video to be processed', async () => {
    // The MCP rate limit refuses a faster poll.
    await new Promise((r) => setTimeout(r, 4000))
    const read = await w.call('get_upload_file', { uploadId: video.uploadId })
    return (read.upload as { processing: boolean }).processing ? null : read
  }, 120_000)
  const seen = watched.upload as { durationMs: number; transcript: { lines: { text: string }[] } | null; storyboard: { sheetCount: number } }
  expect(seen.durationMs > 1000 && seen.transcript!.lines.length > 0 && seen.storyboard.sheetCount > 0 && watched.images.length > 0, 'the video on a comment comes with its transcript and storyboard', seen)
  const listed = async (kind?: string) => ((await w.call('list_uploads', { brandId: 'sc_b1', kind })).uploads as { uploadId: string }[]).map((u) => u.uploadId).join()
  expect((await listed()) === uploadIds[0] && (await listed('video')) === video.uploadId && (await listed('file')) === uploadIds[1], 'list_uploads has the photo, and with kind the video and the file')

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
      request_slide_comment_attachments: { files: [{ fileName: 'x', contentType: 'text/plain', sizeBytes: 1 }] },
      edit_slide_comment: { messageId: replies[0].messageId, text: 'x' },
      delete_slide_comment: { messageId: replies[0].messageId },
      resolve_slide_comment: { commentId, resolved: true },
    }).map(([name, args]) => w.call(name, { carouselId, ...args }, 2)),
  )
  const theirs = await w.call('get_upload_file', { uploadId: uploadIds[0] }, 2)
  expect(theirs.error === 'not_found' && theirs.images.length === 0, "another user's token can't open a file", theirs)
  expect(refused.every((r) => r.isError && r.error === 'not_found'), "another user's token gets not_found from every tool", refused)
  console.log('PASS: verify-mcp-slide-comments')
} finally {
  w.stop()
}
