// Comments on a carousel: pinned to a slide, or on the board as a whole. They live outside the carousel's document, so
// undo, export and the document's size limit never touch them. The operations are in src/server/carousel/comments.ts.
import type { LiveActor } from './agent-actor'

export const MAX_COMMENT = 2000

/** Any file on a message, for context from the creator or to show the agent's work. */
export type SlideCommentAttachment = { id: string; fileName: string; contentType: string; sizeBytes: number }

export const attachmentPath = (id: string) => `/api/comment-attachments/${id}`

export type SlideCommentMessage = {
  /** The first message has its comment's id. */
  id: string
  /** Empty when the message is files alone. */
  text: string
  author: { kind: 'user'; name: string } | Exclude<LiveActor, { kind: 'web' }>
  createdAt: Date
  attachments: SlideCommentAttachment[]
}

/** A point on a slide, in fractions of its width and height, and the layer there, which may be gone since. */
export type SlideSpot = { slideId: string; x: number; y: number; layerId: string | null }

/** The board as a whole: no slide, and no point. */
export const WHOLE_BOARD = { slideId: null, x: null, y: null, layerId: null }

export type CommentSpot = SlideSpot | typeof WHOLE_BOARD

export type SlideComment = CommentSpot & {
  id: string
  /** Counts the comments on the same slide, or on the board, resolved ones too, so the number stays when others resolve. */
  number: number
  resolvedAt: Date | null
  createdAt: Date
  /** Oldest first, never empty. */
  messages: SlideCommentMessage[]
}

/** Open, and a person spoke last, so it is the agent's turn. */
export const isWaiting = (comment: Pick<SlideComment, 'resolvedAt' | 'messages'>) =>
  comment.resolvedAt === null && comment.messages.at(-1)?.author.kind === 'user'
