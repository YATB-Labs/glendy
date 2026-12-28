// Comments pinned to a carousel's slides. They live outside the carousel's document, so undo, export and the document's
// size limit never touch them. The operations are in src/server/carousel/comments.ts.
import type { LiveActor } from './agent-actor'

export const MAX_COMMENT = 2000

export type SlideCommentMessage = {
  /** The first message has its comment's id. */
  id: string
  text: string
  author: { kind: 'user'; name: string } | Exclude<LiveActor, { kind: 'web' }>
  createdAt: Date
}

export type SlideComment = {
  id: string
  slideId: string
  /** Counts the slide's comments, resolved ones too, so the number stays when others resolve. */
  number: number
  /** Where it points, in fractions of the slide's width and height. */
  x: number
  y: number
  /** The layer it was placed on, which may be gone since. */
  layerId: string | null
  resolvedAt: Date | null
  createdAt: Date
  /** Oldest first, never empty. */
  messages: SlideCommentMessage[]
}

/** Open, and a person spoke last, so it is the agent's turn. */
export const isWaiting = (comment: Pick<SlideComment, 'resolvedAt' | 'messages'>) =>
  comment.resolvedAt === null && comment.messages.at(-1)?.author.kind === 'user'
