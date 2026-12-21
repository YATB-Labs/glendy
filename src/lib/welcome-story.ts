// The welcome story a new user sees before onboarding's first step (docs/onboarding-story.md): its screens, and the
// data its scenes add to the showcase's posts and carousel (src/server/showcase/), which the scenes run the app's components on.
import type { Slide } from '#/lib/carousel-doc'
import type { FontName } from '#/lib/brand-kit'
import type { PostStatus } from '#/lib/publish'
import { siteConfig } from '#/lib/site'
import type { PostView } from '#/server/publish/posts'
import type { Platform, SocialAccountId } from '#/server/social/types'

/** Each screen: its headline, a line under it on the screens that need one, and what its scene shows, for a reader who can't see it. */
export const WELCOME_SCREENS = [
  {
    id: 'promise',
    headline: siteConfig.tagline,
    line: `Create beautiful carousels with ${siteConfig.name}.`,
    shows: 'One video becomes two posts: the video, and a carousel made from it.',
  },
  {
    id: 'agent',
    headline: 'Made to pair with your AI subscription',
    line: `Connect the one you already use. It runs ${siteConfig.name} for you.`,
    shows: `Claude, ChatGPT, Claude Code and Codex. One of them, connected to ${siteConfig.name}, makes a carousel from a video and schedules it.`,
  },
  { id: 'posts', headline: 'All your posts in one place', shows: 'The posts of a connected account in a grid. One video is picked and converted to a carousel.' },
  { id: 'carousel', headline: `${siteConfig.name} turns a video into a carousel`, shows: `${siteConfig.name} designing a carousel from a video, slide by slide.` },
  { id: 'scratch', headline: 'Or start a carousel from scratch', shows: `On the Carousels page, Create from scratch opens a dialog. A style is picked, a topic is typed, and ${siteConfig.name} drafts the carousel slide by slide.` },
  { id: 'look', headline: 'Save your look once, reuse it everywhere', shows: 'A slide changes as a Carousel Style and a Brand kit color are picked. Uploads holds photos and videos to reuse.' },
  { id: 'calendar', headline: 'Post now, or schedule it for later', shows: 'A carousel is scheduled to three accounts for Thursday at 9:00 AM and appears on the content calendar.' },
  { id: 'setup', headline: 'Four quick steps to set up', shows: 'About you, your brand, your accounts, and connecting your AI.' },
] as const

export type WelcomeScreenId = (typeof WELCOME_SCREENS)[number]['id']

/** A look to put a slide in: a font for all its text, and a color in place of its accent (null keeps the accent). */
type Look = { font: FontName; accent: string | null }

const HEX = /#[0-9a-f]{6}\b/gi
/** How far a hex color is from gray, 0 to 255. */
const chroma = (hex: string) => {
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
  return Math.max(...rgb) - Math.min(...rgb)
}

/** The slide's accent: the color its layers name most that is not near gray. Null for a slide in grays. */
export function accentOf(slide: Slide): string | null {
  const counts = new Map<string, number>()
  for (const l of slide.layers) {
    const named = l.type === 'html' ? (l.html.match(HEX) ?? []) : l.type === 'text' ? [l.color] : []
    for (const hex of named) if (chroma(hex) > 60) counts.set(hex.toLowerCase(), (counts.get(hex.toLowerCase()) ?? 0) + 1)
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
}

/** `slide` in another look. Works on any slide, since the story restyles whichever carousel the showcase holds. */
export function restyle(slide: Slide, look: Look): Slide {
  const accent = accentOf(slide)
  const recolor = (color: string) => (look.accent && color.toLowerCase() === accent ? look.accent : color)
  return {
    ...slide,
    layers: slide.layers.map((l) => {
      if (l.type === 'html') return { ...l, html: l.html.replace(/font-family:[^;"]+/g, `font-family:${look.font}`).replace(HEX, recolor) }
      if (l.type === 'text') return { ...l, font: look.font, color: recolor(l.color) }
      return l
    }),
  }
}

/** The look scene's made-up second and third styles, and brand kit. The first style is the carousel's own. */
export const DEMO_STYLES = ['Bold poster', 'Soft note']
export const DEMO_KIT: { colors: string[]; font: FontName } = { colors: ['#e11d48', '#15803d', '#fbbf24'], font: 'Anton' }

/** A slide as the look scene steps through it: as made, in the second style's font, then with the brand color. */
export const lookSlides = (slide: Slide) => [slide, restyle(slide, { font: DEMO_KIT.font, accent: null }), restyle(slide, { font: DEMO_KIT.font, accent: DEMO_KIT.colors[0] })]

const PLATFORMS: Platform[] = ['instagram', 'tiktok', 'facebook']

// Local times, so the calendar shows the same days and hours in every time zone. The week itself is made up.
const at = (date: number, hour: number) => new Date(2026, 11, date, hour)
function post(id: string, handle: string, caption: string, when: Date, status: PostStatus, slides = 1): PostView {
  return {
    id,
    brandId: 'demo',
    source: slides > 1 ? 'carousel' : 'upload',
    carouselExportId: null,
    carouselId: null,
    conversionId: null,
    caption,
    scheduledAt: when,
    createdAt: when,
    updatedAt: when,
    status,
    mediaCount: slides,
    cover: { mediaId: null, kind: slides > 1 ? 'image' : 'video', exportId: null },
    accounts: PLATFORMS.map((platform) => ({
      jobId: `${id}-${platform}`,
      accountId: `demo-${platform}` as SocialAccountId,
      platform,
      accountName: handle,
      avatarUrl: null,
      status: status === 'published' ? 'published' : 'scheduled',
      format: null,
      permalink: null,
      errorCode: null,
    })),
  }
}

/** The calendar scene's week: two of the creator's posts that went out, and the carousel the scene schedules. */
export function demoWeek(carousel: { title: string; handle: string; slides: number }, posted: string[]) {
  return {
    start: at(21, 0),
    posted: posted.slice(0, 2).map((caption, i) => post(`demo-posted-${i}`, carousel.handle, caption, at(21 + i * 2, 18), 'published')),
    scheduled: post('demo-scheduled', carousel.handle, carousel.title, at(24, 9), 'scheduled', carousel.slides),
  }
}

/** The agent scene's chat: what the creator asks, the tools the agent calls, and its answer. */
export const DEMO_AGENT = {
  request: 'Turn my latest video into a carousel and schedule it for Thursday at 9.',
  tools: ['list_convertible_posts', 'create_carousel', 'schedule_post'],
  reply: 'Done. Your carousel goes out Thursday at 9:00 AM on Instagram, TikTok and Facebook.',
}

export const SETUP_STEPS = ['About you', 'Your brand', 'Your accounts', 'Connect your AI']

/** The app's sidebar as the desktop scenes draw it: the labels of NAV in src/routes/_app.tsx. */
export const DEMO_NAV = ['Content calendar', 'Posts', 'Carousels', 'Carousel Styles', 'Uploads', 'Brand kit', 'MCP'] as const
