// The editor's comments without React: what the creator just did, shown over what the server has, and the threads
// in the panel's order.
import { finalSlots, type CarouselDoc } from '#/lib/carousel-doc'
import type { SlideComment, SlideCommentMessage } from '#/lib/slide-comments'

/** Something the creator did that the server may not have yet. `retry`: an earlier try may have landed with other words. */
export type Change =
  | { kind: 'add'; comment: SlideComment; retry: boolean }
  | { kind: 'reply'; commentId: string; message: SlideCommentMessage; retry: boolean }
  | { kind: 'edit'; messageId: string; text: string }
  | { kind: 'delete'; messageId: string }
  | { kind: 'resolve'; commentId: string; resolvedAt: Date | null }

function apply(comments: SlideComment[], change: Change): SlideComment[] {
  switch (change.kind) {
    case 'add':
      return comments.some((c) => c.id === change.comment.id) ? comments : [...comments, change.comment]
    case 'reply':
      return comments.map((c) =>
        c.id !== change.commentId || c.messages.some((m) => m.id === change.message.id) ? c : { ...c, messages: [...c.messages, change.message] },
      )
    case 'edit':
      return comments.map((c) => ({ ...c, messages: c.messages.map((m) => (m.id === change.messageId ? { ...m, text: change.text } : m)) }))
    case 'delete':
      // The first message has its comment's id, and takes the thread with it.
      return comments.filter((c) => c.id !== change.messageId).map((c) => ({ ...c, messages: c.messages.filter((m) => m.id !== change.messageId) }))
    case 'resolve':
      return comments.map((c) => (c.id === change.commentId ? { ...c, resolvedAt: change.resolvedAt } : c))
  }
}

/** The server's comments with the changes on top, numbered per slide, and on the board, as the server does. A change the server has already does nothing. */
export function applyChanges(saved: SlideComment[], changes: Change[]): SlideComment[] {
  const counts = new Map<string | null, number>()
  return changes.reduce(apply, saved).map((c) => {
    const number = (counts.get(c.slideId) ?? 0) + 1
    counts.set(c.slideId, number)
    return { ...c, number }
  })
}

/** Everything a comment can be on, in the panel's order: the board as a whole (a null `id`), the Final Carousel, then the board's frames, which have no `number`. */
export function commentPlaces(doc: CarouselDoc): { id: string | null; number: number | null }[] {
  return [
    { id: null, number: null },
    ...finalSlots(doc).flatMap((id, i) => (id ? [{ id, number: i + 1 }] : [])),
    ...(doc.board?.pool ?? []).map(({ id }) => ({ id, number: null })),
  ]
}
