// Made-up data for the landing page's live demos: a cooking creator's posts for the picker, the carousel glendy makes
// from one of them in a serif style, and the script of glendy writing it. No real account, post or person.
import type { CarouselDoc, Layer, Slide } from '#/lib/carousel-doc'
import { carouselRequest, turnTo, type CarouselProgress, type ConversationMessageView, type ConversationPart, type DraftPlan, type DraftTool, type SlideStatus } from '#/lib/carousel'
import type { ConvertiblePost } from '#/server/carousel/conversions'
import type { ShowcaseCarousel } from '#/server/showcase/carousel'

const HANDLE = 'dana.cooks'
const day = (d: number) => new Date(Date.UTC(2026, 10, d))

/** Each post with the cover the demo draws for it: a gradient, a few words over it, and where the creator stands. */
export const DEMO_POSTS: (ConvertiblePost & { look: { gradient: string; words: string; at: 'left' | 'center' | 'right' } })[] = [
  ['4 pasta mistakes you’re probably making', 52_000, 28, 'from-amber-200 via-orange-300 to-rose-400', 'pasta mistakes', 'center'],
  ['Sunday meal prep in 20 minutes', 72_000, 26, 'from-lime-200 via-emerald-300 to-teal-500', 'meal prep', 'right'],
  ['The only focaccia recipe you need', 59_000, 23, 'from-yellow-100 via-amber-200 to-orange-400', 'focaccia', 'left'],
  ['What I eat in a day, honestly', 123_000, 21, 'from-sky-200 via-indigo-300 to-violet-400', 'what I eat', 'center'],
  ['Knife skills: the claw grip', 35_000, 18, 'from-zinc-200 via-zinc-300 to-zinc-500', 'claw grip', 'right'],
  ['$20 grocery haul for the week', 90_000, 16, 'from-emerald-100 via-lime-200 to-yellow-300', '$20 haul', 'left'],
  ['My grandma’s tomato sauce', 105_000, 13, 'from-rose-200 via-red-300 to-red-500', 'nonna’s sauce', 'center'],
  ['Rating viral pasta hacks', 140_000, 10, 'from-fuchsia-200 via-pink-300 to-orange-300', 'viral hacks', 'right'],
].map(([caption, durationMs, date, gradient, words, at], i) => ({
  id: `demo-post-${i + 1}`,
  platform: 'tiktok',
  accountId: 'demo-account',
  accountName: HANDLE,
  caption: caption as string,
  mediaType: 'video',
  surface: null,
  durationMs: durationMs as number,
  permalink: '',
  postedAt: day(date as number),
  hasCover: false,
  blocked: null,
  conversionId: null,
  look: { gradient: gradient as string, words: words as string, at: at as 'left' | 'center' | 'right' },
}))

// The carousel, in the house serif style: white canvas, Instrument Serif headlines with blue italic highlights, Inter
// cards with a black outline. Html layers are authored in px at 1080 wide; y is a fraction of the height, h of the width.
const INK = '#0b0b0b'
const BLUE = '#2f5bff'
const MUTED = '#6b7280'
/** The style's font, accent and paper as the slides' html spells them, for a demo that restyles a slide. */
export const DEMO_LOOK = { font: 'Instrument Serif', accent: BLUE, paper: '#ffffff' }
const BOX = 'width:100%;height:100%;box-sizing:border-box'
const SANS = `font-family:Inter;color:${INK}`
const em = (text: string) => `<span style="font-style:italic;color:${BLUE}">${text}</span>`
const serif = (px: number) => `font-family:Instrument Serif;font-size:${px}px;line-height:1.0;letter-spacing:-2px;color:${INK}`
const CARD = `background:#fff;border:2px solid ${INK};border-radius:28px;box-shadow:0 24px 50px rgba(0,0,0,0.12)`

type At = [x: number, y: number, w: number, h: number]
function slide(n: number, layers: [name: string, at: At, html: string][]): Slide {
  const id = `demoSlide${String(n).padStart(2, '0')}`
  return {
    id: `sl_${id}`,
    layers: [['Background', [0, 0, 1, 1.25], `<div style="${BOX};background:#ffffff"></div>`] as const, ...layers].map(
      ([name, [x, y, w, h], html], i): Layer => ({ type: 'html', id: `ly_${id}${String(i).padStart(2, '0')}`, x, y, w, h, rotation: 0, opacity: 1, name, html }),
    ),
  }
}
const label = (text: string): [string, At, string] => ['Label', [0.0741, 0.0815, 0.8519, 0.0463], `<div style="${BOX};${SANS};font-size:30px;font-weight:700;letter-spacing:4px;color:${BLUE}">${text}</div>`]
const headline = (html: string, y = 0.1259, h = 0.1852, px = 110): [string, At, string] => ['Headline', [0.0741, y, 0.8519, h], `<div style="${BOX};${serif(px)}">${html}</div>`]
const pill = (text: string, dot: string): string =>
  `<div style="${BOX};${CARD};display:flex;align-items:center;padding:0 40px;${SANS};font-size:40px;font-weight:600"><span style="width:28px;height:28px;border-radius:50%;background:${dot};margin-right:28px"></span>${text}</div>`
const step = (text: string, filled = false) =>
  `<div style="${BOX};${filled ? `background:${BLUE};border-radius:28px;color:#fff` : CARD};display:flex;align-items:center;padding:0 44px;${filled ? 'font-family:Inter' : SANS};font-size:40px;font-weight:600">${text}</div>`
const arrow = `<div style="${BOX};display:flex;justify-content:center;align-items:center;font-family:Inter;font-size:60px;color:${BLUE}">↓</div>`
const swipe = (text: string, x = 0.4074, w = 0.1852): [string, At, string] => ['Swipe label', [x, 0.8889, w, 0.0463], `<div style="${BOX};${SANS};font-size:30px;color:${MUTED};text-align:center">${text}</div>`]

const SLIDES: Slide[] = [
  slide(1, [
    headline(`4 pasta<br />${em('mistakes')} you’re<br />probably making`, 0.0815, 0.35, 120),
    ['Card 1', [0.1389, 0.4148, 0.7222, 0.1296], pill('Salting the water', BLUE)],
    ['Card 2', [0.1759, 0.5481, 0.7222, 0.1296], pill('Cooking it too long', INK)],
    ['Card 3', [0.1389, 0.6815, 0.7222, 0.1296], pill('Tossing the water', BLUE)],
    swipe('swipe →'),
  ]),
  slide(2, [
    label('MISTAKE #1'),
    headline(`Not enough<br />${em('salt')}`),
    [
      'Card',
      [0.0741, 0.3333, 0.8519, 0.4074],
      `<div style="${BOX};${CARD};padding:50px;${SANS};font-size:40px;line-height:1.3">${['About 1 tbsp per 4 liters', 'Add it once the water boils', 'Taste it before the pasta goes in']
        .map(
          (t, i) =>
            `<div style="display:flex;align-items:center;margin-bottom:${i < 2 ? 44 : 0}px"><span style="flex:0 0 64px;height:64px;border-radius:50%;background:${i === 0 ? BLUE : INK};color:#fff;font-weight:700;font-size:34px;display:flex;align-items:center;justify-content:center;margin-right:28px">${i + 1}</span>${t}</div>`,
        )
        .join('')}</div>`,
    ],
    ['Callout', [0.0741, 0.7333, 0.8519, 0.1852], `<div style="${BOX};${serif(96)};letter-spacing:-1px">Like the ${em('sea')}, not a sip.</div>`],
  ]),
  slide(3, [
    label('MISTAKE #2'),
    headline(`Cooking it<br />${em('too long')}`),
    ['Big number', [0.0741, 0.3407, 0.8519, 0.2778], `<div style="${BOX};font-family:Instrument Serif;font-style:italic;font-size:340px;line-height:1;color:${BLUE}">−2</div>`],
    ['Number label', [0.0741, 0.6296, 0.8519, 0.0926], `<div style="${BOX};${SANS};font-size:44px;font-weight:600">minutes off the time on the box</div>`],
    ['Note', [0.0741, 0.6963, 0.8519, 0.0556], `<div style="${BOX};${SANS};font-size:34px;color:${MUTED}">It finishes cooking in the sauce.</div>`],
    ['Divider', [0.0741, 0.8, 0.8519, 0.0037], `<div style="${BOX};background:${INK}"></div>`],
    ['Source', [0.0741, 0.8222, 0.8519, 0.0463], `<div style="${BOX};${SANS};font-size:28px;color:${MUTED}">Works for penne, rigatoni and spaghetti</div>`],
  ]),
  slide(4, [
    label('MISTAKE #3'),
    headline(`Pouring out<br />the ${em('pasta water')}`),
    ['Step 1', [0.0741, 0.3407, 0.8519, 0.1111], step('Scoop a cup before you drain')],
    ['Arrow 1', [0.0741, 0.4519, 0.8519, 0.0741], arrow],
    ['Step 2', [0.0741, 0.5259, 0.8519, 0.1111], step('Splash it into the sauce')],
    ['Arrow 2', [0.0741, 0.637, 0.8519, 0.0741], arrow],
    ['Step 3', [0.0741, 0.7111, 0.8519, 0.1111], step('Glossy sauce that clings', true)],
  ]),
  slide(5, [
    label('MISTAKE #4'),
    headline(`Rinsing it<br />${em('after')}`),
    [
      'Timeline',
      [0.0741, 0.3481, 0.8519, 0.463],
      `<div style="${BOX};border-left:4px solid ${INK};padding-left:56px;${SANS};font-size:42px;font-weight:600;display:flex;flex-direction:column;justify-content:space-between;padding-top:8px;padding-bottom:8px">${[
        ['0:00', 'Drain'],
        ['0:10', 'Straight into the pan'],
        ['0:20', 'A splash of pasta water'],
        ['1:00', 'Toss, then serve'],
      ]
        .map(([t, s]) => `<div style="display:flex;align-items:center"><span style="width:32px;height:32px;border-radius:50%;background:${BLUE};margin-left:-74px;margin-right:42px"></span><span style="color:${BLUE};margin-right:24px">${t}</span>${s}</div>`)
        .join('')}</div>`,
    ],
    ['Card', [0.0741, 0.8296, 0.8519, 0.0926], `<div style="${BOX};${CARD};display:flex;align-items:center;padding:0 40px;${SANS};font-size:34px;font-weight:600">Rinsing washes off what holds the sauce.</div>`],
  ]),
  slide(6, [
    headline(`Cook it once.<br />${em('Nail it')}<br />every time.`, 0.0815, 0.35, 120),
    ...(['Salt', 'Timing', 'Pasta water'] as const).map(
      (chip, i): [string, At, string] => [
        `Chip ${i + 1}`,
        [0.0741, 0.4519 + i * 0.0926, 0.2 + chip.length * 0.022, 0.0741],
        `<div style="${BOX};border-radius:999px;${i === 2 ? `background:${BLUE};color:#fff;font-family:Inter` : `border:2px solid ${INK};${SANS}`};display:flex;align-items:center;justify-content:center;font-size:34px;font-weight:600">${chip}</div>`,
      ],
    ),
    swipe('Follow for more recipes →', 0.0741, 0.6),
  ]),
]

export const DEMO_CAROUSEL: CarouselDoc = { v: 1, title: '4 pasta mistakes you’re probably making', aspect: '4:5', slides: SLIDES }

/** A draft's conversation as the editor shows it once done, and the same with every step still under way, part for part. */
type ReplayMessages = ShowcaseCarousel['messages']

type Step = [tool: DraftTool, doing: string, did: string, detail?: string]

/** A one-turn conversation from its words and steps, as `ReplayMessages`. */
function scripted(request: string, parts: (string | Step)[]): ReplayMessages {
  const at = day(28)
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

/** The made-up draft's conversation, in the shape the editor saves one. */
export const DEMO_MESSAGES = scripted(carouselRequest('Clean serif'), [
  ['list_styles', 'Looking at your styles', 'Looked at your styles'],
  ['get_style', 'Reading your style', 'Read your style: Clean serif'],
  'I’ll use your “Clean serif” style: white canvas, serif headlines with blue italic highlights. Six slides, one per mistake.',
  ['set_outline', 'Writing the outline', 'Wrote the outline: 6 slides'],
  ...SLIDES.flatMap((_, i): (string | Step)[] => [
    ['write_slide', `Writing slide ${i + 1}`, `Wrote slide ${i + 1}`],
    ['render_slide', `Checking slide ${i + 1}`, `Checked slide ${i + 1}`],
    ...(i === 1
      ? ['Slide 2’s card sits a little low. Nudging it up so the callout has room.', ['write_slide', 'Fixing slide 2', 'Fixed slide 2', 'moved the card up, more room for the callout'] as Step]
      : []),
  ]),
  'Your carousel is ready: six slides, one per mistake. Change anything you like.',
])

/** The made-up carousel as the showcase, for when there is no real one: made from the first made-up post. */
export const DEMO_SHOWCASE: ShowcaseCarousel = {
  title: DEMO_CAROUSEL.title,
  doc: DEMO_CAROUSEL,
  postId: DEMO_POSTS[0].id,
  video: { platform: 'tiktok', handle: HANDLE, caption: DEMO_POSTS[0].caption, durationMs: DEMO_POSTS[0].durationMs, hasCover: false },
  styleTitle: 'Clean serif',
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

/** What a slide is about, for its slot before it is written: its headline's words, or its number. */
function ideaOf(slide: Slide, i: number) {
  const layer = slide.layers.find((l) => l.type === 'html' && /headline/i.test(l.name)) ?? slide.layers.find((l) => l.type === 'text')
  const words = layer?.type === 'html' ? layer.html.replace(/<br\s*\/?>/g, ' ').replace(/<[^>]+>/g, '') : layer?.type === 'text' ? layer.text : ''
  return words.replace(/\s+/g, ' ').trim() || `Slide ${i + 1}`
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
