// The data the landing page's live demos and the welcome story run on without a showcase (src/server/showcase/): a
// snapshot of Thomas's latest TikTok videos and of one carousel he made in production from one of them, with its
// photo, the videos' covers and a clip of the video in public/landing. Only the script of glendy writing it is made up.
import { carouselRequest, turnTo, type CarouselProgress, type ConversationMessageView, type ConversationPart, type DraftPlan, type DraftTool, type SlideStatus } from '#/lib/carousel'
import { CarouselDoc, type Slide } from '#/lib/carousel-doc'
import type { ConvertiblePost } from '#/server/carousel/conversions'
import type { ShowcaseCarousel } from '#/server/showcase/carousel'
import snapshot from './landing-snapshot.json'

const HANDLE = 'youraveragetechbro'
const STYLE = 'YATB'
// The TikTok post of the video the carousel was made from. The showcase lists it too.
const SOURCE_POST = '7965115c-e842-479b-b64e-a74ae3bb8960'

export const DEMO_POSTS: ConvertiblePost[] = snapshot.posts.map((p) => ({
  ...p,
  platform: 'tiktok',
  accountId: 'demo-account',
  accountName: HANDLE,
  mediaType: 'video',
  surface: null,
  permalink: '',
  postedAt: new Date(p.postedAt),
  hasCover: true,
  blocked: null,
  conversionId: null,
}))

const BUNDLED_COVERS = new Set(snapshot.posts.map((p) => p.id))
/** A showcase post's cover: the bundled file for a snapshot post, else the showcase's route. */
export const coverSrc = (postId: string) => (BUNDLED_COVERS.has(postId) ? `/landing/posts/${postId}.jpg` : `/api/showcase/${postId}/cover`)

/** The first seconds of the video the carousel was made from, muted. */
export const DEMO_VIDEO = { src: '/landing/agents-source.mp4', poster: '/landing/agents-source-poster.jpg' }

const PHOTOS: Record<string, string> = { ph_abf4bb1f01c1: '/landing/agents-cover.jpg' }
/** A demo slide's photo. Only the snapshot has any: the showcase refuses a carousel with photos. */
export const demoPhotoSrc = (photoId: string) => PHOTOS[photoId] ?? ''

export const DEMO_CAROUSEL: CarouselDoc = CarouselDoc.parse(snapshot.doc)

/** A draft's conversation as the editor shows it once done, and the same with every step still under way, part for part. */
type ReplayMessages = ShowcaseCarousel['messages']

type Step = [tool: DraftTool, doing: string, did: string, detail?: string]

/** A one-turn conversation from its words and steps, as `ReplayMessages`. */
function scripted(request: string, parts: (string | Step)[]): ReplayMessages {
  const at = new Date(Date.UTC(2026, 11, 12))
  const user: ConversationMessageView = { seq: 0, role: 'user', createdAt: at, parts: [{ type: 'text', text: request }] }
  const reply = (under: boolean): ConversationMessageView => ({
    seq: 1,
    role: 'assistant',
    createdAt: at,
    parts: parts.map((p, i): ConversationPart =>
      typeof p === 'string' ? { type: 'text', text: p } : { type: 'step', id: `step-${i}`, tool: p[0], label: under ? p[1] : p[2], status: under ? 'running' : 'done', detail: p[3] ?? null },
    ),
  })
  return { done: [user, reply(false)], doing: [user, reply(true)] }
}

/** The script of the draft's conversation, in the shape the editor saves one. */
export const DEMO_MESSAGES = scripted(carouselRequest(STYLE), [
  ['list_styles', 'Looking at your styles', 'Looked at your styles'],
  ['get_style', 'Reading your style', `Read your style: ${STYLE}`],
  `I’ll use your “${STYLE}” style: a photo cover with an outlined title, then white slides with blue highlights and a graphic each. Five slides: the cover, your three agents, and the takeaway.`,
  ['set_outline', 'Writing the outline', 'Wrote the outline: 5 slides'],
  ...DEMO_CAROUSEL.slides.flatMap((_, i): (string | Step)[] => [
    ['write_slide', `Writing slide ${i + 1}`, `Wrote slide ${i + 1}`],
    ['render_slide', `Checking slide ${i + 1}`, `Checked slide ${i + 1}`],
    ...(i === 1
      ? ['Slide 2’s graphic sits close to the text. Moving it down so the headline has room.', ['write_slide', 'Fixing slide 2', 'Fixed slide 2', 'moved the graphic down, more room for the headline'] as Step]
      : []),
  ]),
  'Your carousel is ready: five slides, one per agent, with the takeaway last. Change anything you like.',
])

const source = DEMO_POSTS.find((p) => p.id === SOURCE_POST)!

/** The snapshot carousel as the showcase, for when there is no live one. */
export const DEMO_SHOWCASE: ShowcaseCarousel = {
  title: DEMO_CAROUSEL.title,
  doc: DEMO_CAROUSEL,
  postId: SOURCE_POST,
  video: { platform: 'tiktok', handle: HANDLE, caption: source.caption, durationMs: source.durationMs, hasCover: true },
  styleTitle: STYLE,
  messages: DEMO_MESSAGES,
}

/** One moment of a replayed draft: what the editor shows, and how long it stays. */
type DemoFrame = { progress: CarouselProgress; messages: ConversationMessageView[]; done: boolean; ms: number }

// Close to the editor's own pace: each layer takes its cursor a move and a drag (live-slots' MOVE_MS + DRAG_MS).
const LAYER_MS = 400
const CHECK_MS = 1500
const STEP_MS = 700
const readMs = (text: string) => Math.min(3500, Math.max(1200, text.length * 30))

/** The slide a step's label names, as "Wrote slide 3" does, from 0. */
const slideOf = (label: string) => {
  const n = /\bslide (\d+)/i.exec(label)?.[1]
  return n === undefined ? undefined : Number(n) - 1
}

/** What a slide is about, for its slot before it is written: its headline's words, else its first words, or its number. */
function ideaOf(slide: Slide, i: number) {
  const words = slide.layers.flatMap((l) => {
    const text = (l.type === 'html' ? l.html.replace(/<[^>]+>/g, ' ') : l.type === 'text' ? l.text : '').replace(/\s+/g, ' ').trim()
    return text ? [{ text, headline: l.type === 'html' && /headline/i.test(l.name) }] : []
  })
  return (words.find((w) => w.headline) ?? words[0])?.text ?? `Slide ${i + 1}`
}

/**
 * A finished draft replayed from scratch, frame by frame, from its conversation: each of Glendy's words shows, then
 * each step under way and then done. The outline shows the slots, a slide's write builds that slide layer by layer,
 * and its check scans it. The last frame is the draft as it ended.
 */
export function replayFrames(doc: CarouselDoc, { done, doing }: ReplayMessages): DemoFrame[] {
  const count = doc.slides.length
  const plan: DraftPlan = {
    title: doc.title,
    look: { displayFont: '', bodyFont: '', sizes: { headline: 0, subhead: 0, body: 0, label: 0 }, colors: { background: '', text: '', muted: '', accent: '', highlight: '' }, margin: 0, background: '', decoration: '' },
    slides: doc.slides.map((s, i) => ({ idea: ideaOf(s, i), layout: '', content: [] })),
  }
  const frames: DemoFrame[] = []
  const shown: ConversationMessageView[] = []
  let outlined = false
  let slides: (Slide | null)[] = Array.from({ length: count }, () => null)
  let status: SlideStatus[] = Array.from({ length: count }, () => 'queued')
  const push = (ms: number, building?: number, finished = false) =>
    frames.push({
      progress: {
        aspect: doc.aspect,
        plan: outlined ? plan : null,
        slides: outlined ? [...slides] : [],
        slideStatus: outlined ? [...status] : [],
        building: building === undefined ? [] : [{ index: building, slide: doc.slides[building] }],
      },
      // While it plays, Glendy's reply is never `thinking`: its steps show what it is doing. At the end, the saved conversation.
      messages: finished ? done : shown.map((m) => ({ ...m, parts: [...m.parts] })),
      done: finished,
      ms,
    })
  done.forEach((message, m) => {
    if (message.role === 'user') {
      shown.push(message)
      return push(1200)
    }
    const view: ConversationMessageView = { ...message, parts: [], thinking: false }
    shown.push(view)
    message.parts.forEach((part, p) => {
      if (part.type === 'text') {
        view.parts.push(part)
        return push(readMs(part.text))
      }
      const under = doing[m]?.parts[p]
      view.parts.push({ ...part, label: under?.type === 'step' ? under.label : part.label, status: part.tool === 'write_slide' ? 'writing' : 'running' })
      const index = slideOf(part.label)
      const onSlide = index !== undefined && index < count && outlined
      if (part.tool === 'write_slide' && onSlide) {
        push(doc.slides[index].layers.length * LAYER_MS + 300, index)
        slides[index] = doc.slides[index]
        status = turnTo(status, index, 'designing')
      } else if (part.tool === 'render_slide' && onSlide) {
        status = turnTo(status, index, 'checking')
        push(CHECK_MS)
      } else push(STEP_MS)
      if (part.tool === 'set_outline') outlined = true
      view.parts[view.parts.length - 1] = part
    })
  })
  outlined = true
  slides = [...doc.slides]
  status = turnTo(status, null, 'done')
  push(5000, undefined, true)
  return frames
}
