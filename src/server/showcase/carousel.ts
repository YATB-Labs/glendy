// The showcase carousel: one finished draft, named by SHOWCASE_CAROUSEL, that the public landing page replays being
// built and lets visitors swipe. Public with no actor, so it reaches only a draft made from a showcase post (a video
// of the SHOWCASE_ACCOUNT account, still connected), and only its slides and the messages of the turn that drafted it.
import { env } from 'cloudflare:workers'
import { and, desc, eq, sql } from 'drizzle-orm'
import type { ConversationMessageView } from '#/lib/carousel'
import { CarouselDoc, layerPhotos } from '#/lib/carousel-doc'
import { forModel, messageViews, toolCalls, turnMessages } from '#/server/carousel/chat'
import { assemble, slideRowsOf } from '#/server/carousel/slides'
import { db } from '#/server/db/client'
import { PLATFORMS, boardSource, carousel, glendyTurn, post, socialAccount } from '#/server/db/schema'
import { showcaseAccount, showcaseOnly } from './posts'

export type ShowcaseCarousel = {
  title: string
  doc: CarouselDoc
  /** The showcase post it was made from, so the picker can start on it, and its video. */
  postId: string
  video: { platform: (typeof PLATFORMS)[number]; handle: string; caption: string | null; durationMs: number | null; hasCover: boolean }
  /** The style the draft used, as its get_style step named it. */
  styleTitle: string | null
  /**
   * The draft's messages as the editor shows them once done, and the same with every step still under way, part for
   * part, so a replay can show each step's "Writing slide 2" before its "Wrote slide 2".
   */
  messages: { done: ConversationMessageView[]; doing: ConversationMessageView[] }
}

/**
 * The showcase carousel. `not_configured` without SHOWCASE_CAROUSEL or SHOWCASE_ACCOUNT; `not_found` unless it is a
 * finished draft of a showcase post; `has_photos` when a slide shows a photo, which the public page has no route for.
 */
export async function getShowcaseCarousel(): Promise<{ ok: true; carousel: ShowcaseCarousel } | { ok: false; error: 'not_configured' | 'not_found' | 'has_photos' }> {
  const id = String(env.SHOWCASE_CAROUSEL ?? '')
  const account = showcaseAccount()
  if (!id || !account) return { ok: false, error: 'not_configured' }
  // One batch, so the carousel row and its slides come from the same revision.
  const [[row], slides] = await db.batch([
    db
      .select({ id: carousel.id, title: carousel.title, aspect: carousel.aspect, postId: sql<string>`${post.id}`.as('post_id'), platform: post.platform, handle: socialAccount.handle, caption: post.caption, postTitle: sql<string | null>`${post.title}`.as('post_title'), durationMs: post.durationMs })
      .from(carousel)
      .innerJoin(boardSource, eq(boardSource.boardId, carousel.boardId))
      .innerJoin(post, eq(post.id, boardSource.postId))
      .innerJoin(socialAccount, eq(socialAccount.id, post.socialAccountId))
      .where(and(eq(carousel.id, id), eq(carousel.status, 'draft'), showcaseOnly(account)))
      .limit(1),
    slideRowsOf(id),
  ])
  const stored = row ? assemble(row, slides) : null
  const doc = stored ? CarouselDoc.safeParse(stored.doc) : null
  if (!row || !doc?.success) return { ok: false, error: 'not_found' }
  // shortcut: a slide photo needs its own public route; add one if the showcase should ever have photos.
  if (doc.data.slides.some((s) => layerPhotos(s.layers).length)) return { ok: false, error: 'has_photos' }

  const turn = await db.select({ id: glendyTurn.id }).from(glendyTurn).where(eq(glendyTurn.carouselId, id)).orderBy(desc(glendyTurn.createdAt)).get()
  // The creator's message and the draft, without the source's processing.
  const rows = turn ? forModel(await turnMessages(turn.id)) : []
  // Without the calls' results, and with every call under way, the same messages read as the steps being taken.
  const calls = rows.flatMap(toolCalls)
  const pending = rows.map((r) => ({ ...r, content: r.content.filter((m) => m.role !== 'tool') }))
  const doing = messageViews(pending, { seq: -1, thinking: false, parts: [], status: Object.fromEntries(calls.map((c) => [c.id, 'running' as const])) })
  const styleTitle = rows.flatMap((r) => r.content).find((m) => m.role === 'tool' && typeof m.metadata?.styleTitle === 'string')?.metadata?.styleTitle
  return {
    ok: true,
    carousel: { title: row.title || doc.data.title, doc: doc.data, postId: row.postId, video: { platform: row.platform, handle: row.handle ?? account.handle, caption: row.caption ?? row.postTitle, durationMs: row.durationMs, hasCover: true }, styleTitle: typeof styleTitle === 'string' ? styleTitle : null, messages: { done: messageViews(rows), doing } },
  }
}
