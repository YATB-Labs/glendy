// Script Writer vocabulary shared by the operations (server) and the workspace pages (client).
import type { PostError } from '#/lib/carousel'
import type { SCRIPT_SOURCE_STATUSES } from '#/server/db/schema'

export type ScriptSourceStatus = (typeof SCRIPT_SOURCE_STATUSES)[number]

/** A link source fails as its post does; any source can fail its breakdown. */
export type ScriptSourceError = PostError | 'breakdown_failed'

/** The longest workspace name or chat title. The script_workspace and script_chat CHECKs hold the same number. */
export const MAX_NAME = 80

export const workspaceName = (name: string | null) => name ?? 'Untitled workspace'

/** An untitled chat is "Chat N", N by creation order in its workspace. */
export const chatName = (chat: { title: string | null; number: number }) => chat.title ?? `Chat ${chat.number}`

export const SOURCE_STATUS_COPY: Record<ScriptSourceStatus, string> = {
  queued: 'Waiting its turn…',
  processing: 'Watching it…',
  breaking_down: 'Breaking it down…',
  ready: 'Ready',
  failed: 'Couldn’t break this one down',
}

/** How wide the creator dragged a workspace's Posts panel, in CSS pixels. Kept a year in this cookie. */
export const POSTS_WIDTH_COOKIE = 'glendy-posts-width'
export const POSTS_WIDTH = { min: 280, default: 336, max: 640 } as const
/** The chat keeps at least this much room beside the posts. */
export const CHAT_MIN_WIDTH = 448

/** A width the Posts panel can take with at most `room` pixels beside the chat's minimum. */
export const clampPostsWidth = (width: number, room: number = POSTS_WIDTH.max) =>
  Math.round(Math.max(POSTS_WIDTH.min, Math.min(width, room, POSTS_WIDTH.max)))

/** The saved width from a cookie value, or the default when it is missing or not a number. */
export function parsePostsWidth(raw: string | undefined) {
  const width = Number(raw)
  return raw && Number.isFinite(width) ? clampPostsWidth(width) : POSTS_WIDTH.default
}
