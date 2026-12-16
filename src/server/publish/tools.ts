// Scheduling tools, shared by Glendy's board chat and the MCP server (spread into TOOLS in ../carousel/tools.ts). Each
// is a thin adapter over the publish operations. schedule_post needs a time on purpose: agents schedule, they do not
// post now. A draft caption has no tool: the agent writes it into schedule_post.caption.
import { z } from 'zod'
import { EXPORT_SIZE, finalSlots } from '#/lib/carousel-doc'
import { POST_STATUSES } from '#/lib/publish'
import { whatAccountGets } from '#/lib/publish-rules'
import { sha256 } from '#/lib/takes'
import { ownedDraft } from '#/server/carousel/carousels'
import type { CarouselTool, ToolContext } from '#/server/carousel/tools'
import type { Actor } from '#/server/social/connect'
import { postCarousel } from './carousel-post'
import { listPublishTargets } from './jobs'
import { listPosts } from './posts'
import { PUBLISHERS } from './publishers'
import { cancelScheduledPost, reschedulePost } from './schedule'

const tool = <I extends z.ZodObject>(name: string, description: string, input: I, run: (actor: Actor, input: z.infer<I>, ctx: ToolContext) => Promise<unknown>) => ({ name, description, input, run }) as CarouselTool

/** A uuid made from `seed`, the same every time: a retried call finds the post and jobs it made. */
const uuidFrom = async (seed: string) => {
  const h = await sha256(seed)
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-${((parseInt(h[16], 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`
}

const carouselId = z.string().min(1).describe('The carousel, by id.')
const postId = z.string().min(1).describe('The post, by id (from schedule_post or list_posts).')
const when = z.iso.datetime({ offset: true })

export const PUBLISH_TOOLS: CarouselTool[] = [
  tool(
    'list_post_targets',
    "Lists the accounts the carousel's brand can post to. Each says its platform, whether it is blocked (needs_reauth, missing_scope, unsupported), the post format and caption limit it gives these slides, and the JSON Schema of the settings schedule_post passes through for it.",
    z.object({ carouselId }),
    async (actor, { carouselId: id }) => {
      const draft = await ownedDraft(actor, id)
      if (!draft.ok) return draft
      const { brandId, doc } = draft.row
      const found = await listPublishTargets(actor, { brandId })
      if (!found.ok) return found
      const [width, height] = EXPORT_SIZE[doc.aspect]
      const slides = doc.slides.map(() => ({ kind: 'image' as const, sizeBytes: 0, durationMs: null, width, height }))
      return {
        ok: true,
        targets: found.targets.map((t) => {
          const gets = whatAccountGets(t.platform, slides)
          return {
            accountId: t.accountId,
            platform: t.platform,
            handle: t.handle,
            displayName: t.displayName,
            blocked: t.blocked,
            ...(gets.ok ? { format: gets.format, captionMax: gets.captionMax } : { cannotTake: gets.reason }),
            settings: z.toJSONSchema(PUBLISHERS[t.platform].settings, { io: 'input', unrepresentable: 'any' }),
          }
        }),
      }
    },
  ),
  tool(
    'schedule_post',
    "Schedules the carousel's current revision to post later to one or more accounts, with one shared caption and optional per-account captions and platform settings (as list_post_targets describes them; nothing is defaulted for you). Returns the postId and each account's outcome. Sending the same batchId again returns the same post and posts nothing twice. Check the result with list_posts.",
    z.object({
      carouselId,
      batchId: z.uuid().optional().describe('Your id for this post. Sending the same id again makes it once.'),
      scheduledAt: when.describe('When to post, ISO 8601 with a time zone, in the future and within a year.'),
      caption: z.string().describe('The shared caption. Each account checks it against its captionMax.'),
      slides: z.array(z.number().int().min(1)).min(1).optional().describe("Slide numbers from get_carousel's Final Carousel, in the order to post. Omit for all."),
      targets: z
        .array(
          z.object({
            accountId: z.string().min(1).describe('An accountId from list_post_targets.'),
            caption: z.string().optional().describe("This account's own caption, in place of the shared one."),
            settings: z.record(z.string(), z.unknown()).optional().describe("The platform's settings for this account."),
          }),
        )
        .min(1)
        .max(20),
    }),
    async (actor, { carouselId: id, batchId, scheduledAt, caption, slides, targets }) => {
      const draft = await ownedDraft(actor, id)
      if (!draft.ok) return draft
      const { doc, revision } = draft.row
      const numbers = finalSlots(doc)
      const ordinals = slides
        ? slides.map((n) => doc.slides.findIndex((s) => numbers.indexOf(s.id) + 1 === n))
        : doc.slides.map((_, i) => i)
      if (ordinals.includes(-1)) return { ok: false, error: 'bad_slides' }
      const seed = `${actor.userId}.${id}.${batchId ?? crypto.randomUUID()}`
      const post = await uuidFrom(seed)
      const result = await postCarousel(actor, {
        postId: post,
        carouselId: id,
        revision,
        ordinals,
        caption,
        scheduledAt: new Date(scheduledAt),
        targets: await Promise.all(targets.map(async (t) => ({ ...t, jobId: await uuidFrom(`${seed}.${t.accountId}`), settings: t.settings ?? {} }))),
      })
      if (!result.ok) return result
      const posts = result.posts.map((p) => (p.ok ? { accountId: p.accountId, ok: true, jobId: p.job.id, status: p.job.status } : { accountId: p.accountId, ok: false, error: p.error }))
      return result.posts.some((p) => p.ok) ? { ok: true, postId: post, scheduledAt, revision, posts } : { ok: false, error: 'no_target_accepted', posts }
    },
  ),
  tool(
    'list_posts',
    "Lists the carousel's brand's posts, newest first, with each post's status, schedule, and per-account outcome. Filter by status and by a time range (a scheduled post counts at its scheduledAt).",
    z.object({
      carouselId,
      statuses: z.array(z.enum(POST_STATUSES)).optional(),
      from: when.optional().describe('At or after this time.'),
      to: when.optional().describe('Before this time.'),
      cursor: z.string().optional().describe('nextCursor of the page before.'),
    }),
    async (actor, { carouselId: id, ...filters }) => {
      const draft = await ownedDraft(actor, id)
      return draft.ok ? listPosts(actor, { brandId: draft.row.brandId, ...filters }) : draft
    },
  ),
  tool(
    'reschedule_post',
    'Moves a scheduled post to a new time, in the future and within a year. Fails with already_started once an account has begun posting.',
    z.object({ postId, scheduledAt: when }),
    async (actor, input) => {
      const result = await reschedulePost(actor, input)
      return result.ok ? { ok: true, postId: result.post.id, scheduledAt: result.post.scheduledAt, status: result.post.status } : result
    },
  ),
  tool('cancel_scheduled_post', 'Cancels a scheduled post before it starts posting. The post is removed, so list_posts no longer shows it. Fails with already_started once an account has begun posting.', z.object({ postId }), (actor, input) => cancelScheduledPost(actor, input)),
]
