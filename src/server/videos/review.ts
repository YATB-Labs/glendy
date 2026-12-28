// The review page an agent opens on the creator's own computer (public/video-review.mjs), where cuts play from disk before
// they are uploaded. A signed key for one video stands in for the session: it reads that video and comments on it, for a day.
import { env } from 'cloudflare:workers'
import { z } from 'zod'
import { shellQuote } from '#/lib/format'
import { signUntil, verifyUntil } from '#/server/signing'
import { attachmentsOf, listVideoComments, type VideoCommentFile } from './comments'
import { getVideo, videoIdInput, type VideoActor } from './videos'

const PURPOSE = 'glendy video review v1'
const KEY_TTL_S = 24 * 60 * 60
const signedText = (userId: string, videoId: string) => `${userId}/${videoId}`

export const requestVideoReviewInput = videoIdInput.extend({
  files: z
    .array(z.object({ fileId: z.string().min(1).describe("The asset's or draft's id from get_video, the fileId its upload request returned, or the uploadId of a comment's attachment."), path: z.string().min(1).max(1024).describe('Its absolute path on this computer.') }))
    .max(100)
    .default([])
    .describe('The files the page plays from this computer. The others play from the cloud, once uploaded. Add more at any time by calling this again.'),
})

/** The command that serves the video's review page on localhost, and prints its URL. The paths are only in the command: nothing here keeps them. */
export async function requestVideoReview(actor: VideoActor, { videoId, files }: z.infer<typeof requestVideoReviewInput>, now = Date.now()) {
  const found = await getVideoReview(actor, { videoId, onDisk: [] })
  const ids = found.ok && new Set([...found.assets, ...found.drafts, ...attachmentsOf(found.comments)].map((file) => file.id))
  if (!ids || files.some((file) => !ids.has(file.fileId))) return { ok: false, error: 'not_found' } as const
  const { expires, sig } = await signUntil(PURPOSE, signedText(actor.userId, videoId), KEY_TTL_S, now)
  const args = [new URL(env.BETTER_AUTH_URL).origin, videoId, [actor.userId, videoId, expires, sig].join('.'), ...files.flatMap((file) => [file.fileId, file.path])]
  const script = '"$HOME/.glendy/video-review.mjs"'
  // Moved into place whole: another command may be running the script.
  const fresh = '"$HOME/.glendy/video-review.$$.mjs"'
  return {
    ok: true,
    command: `mkdir -p "$HOME/.glendy" && curl -fsS -o ${fresh} ${shellQuote(`${args[0]}/video-review.mjs`)} && mv ${fresh} ${script} && node ${script} ${args.map(shellQuote).join(' ')}`,
    expiresAt: new Date(expires * 1000).toISOString(),
  } as const
}

/** Who a review key speaks for, and the one video it opens. Null for a forged or an expired one. */
export async function reviewKeyActor(key: string | null | undefined, now = Date.now()): Promise<(VideoActor & { onlyVideoId: string }) | null> {
  const [userId, videoId, expires, sig, ...rest] = (key ?? '').split('.')
  if (!sig || rest.length || !(await verifyUntil(PURPOSE, signedText(userId, videoId), expires, sig, now))) return null
  return { userId, onlyVideoId: videoId }
}

/** What the review page shows. A file on the reader's computer, one of `onDisk`, plays there before it is uploaded. */
export async function getVideoReview(actor: VideoActor, { videoId, onDisk }: { videoId: string; onDisk: string[] }) {
  const [found, reviewed] = await Promise.all([getVideo(actor, { videoId }), listVideoComments(actor, { videoId, status: 'all' })])
  if (!found.ok || !reviewed.ok) return { ok: false, error: 'not_found' } as const
  const here = <F extends { id: string; status: 'uploading' | 'ready' }>(file: F) => (file.status === 'uploading' && onDisk.includes(file.id) ? { ...file, status: 'ready' as const, onDisk: true } : file)
  const withFiles = <C extends { attachments: VideoCommentFile[] }>(comment: C) => ({ ...comment, attachments: comment.attachments.map(here) })
  const comments = reviewed.comments.map((thread) => ({ ...withFiles(thread), replies: thread.replies.map(withFiles) }))
  return { ...found, assets: found.assets.map(here), drafts: found.drafts.map(here), comments }
}
