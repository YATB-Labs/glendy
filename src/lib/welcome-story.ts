// The welcome story a new user sees before onboarding's first step (docs/onboarding-story.md): its screens, and the
// made-up data its scenes run the app's components on. The creator and carousel are the landing demos' (landing-demo.ts).
import type { Slide } from '#/lib/carousel-doc'
import { DEMO_CAROUSEL, DEMO_LOOK, DEMO_POSTS } from '#/lib/landing-demo'
import type { PostStatus } from '#/lib/publish'
import { siteConfig } from '#/lib/site'
import type { PostView } from '#/server/publish/posts'
import type { Platform, SocialAccountId } from '#/server/social/types'

/** Each screen: its headline, and what its scene shows, for a reader who can't see it. */
export const WELCOME_SCREENS = [
  { id: 'promise', headline: siteConfig.tagline, shows: 'One video becomes two posts: the video, and a carousel made from it.' },
  { id: 'posts', headline: 'All your posts in one place', shows: 'Posts from TikTok, Instagram and Facebook in a grid with their views. One video is picked and converted to a carousel.' },
  { id: 'carousel', headline: `${siteConfig.name} turns a video into a carousel`, shows: `${siteConfig.name} designing a carousel from a video, slide by slide.` },
  { id: 'look', headline: 'Save your look once, reuse it everywhere', shows: 'A slide changes as a Carousel Style and a Brand kit color are picked. Uploads holds photos and videos to reuse.' },
  { id: 'calendar', headline: 'Post now, or schedule it for later', shows: 'A carousel is scheduled to three accounts for Thursday at 9:00 AM and appears on the content calendar.' },
  { id: 'agent', headline: 'Or let your AI agent run it for you', shows: `An AI agent connected to ${siteConfig.name} makes a carousel from a video and schedules it.` },
  { id: 'setup', headline: 'Three quick steps to set up', shows: 'About you, your brand, and your accounts.' },
] as const

export type WelcomeScreenId = (typeof WELCOME_SCREENS)[number]['id']

export const DEMO_HANDLE = DEMO_POSTS[0].accountName ?? ''
export const DEMO_VIEWS = ['48K', '12K', '31K', '9.4K', '22K', '15K', '7.1K', '64K']

type Look = typeof DEMO_LOOK

/** `slide` in another look: the demo style's font, accent and paper swapped in its html layers. */
export function restyle(slide: Slide, look: Look): Slide {
  const swap = (html: string) =>
    html.replaceAll(DEMO_LOOK.font, look.font).replaceAll(DEMO_LOOK.accent, look.accent).replaceAll(`background:${DEMO_LOOK.paper}`, `background:${look.paper}`)
  return { ...slide, layers: slide.layers.map((l) => (l.type === 'html' ? { ...l, html: swap(l.html) } : l)) }
}

export const DEMO_STYLES = ['Clean serif', 'Bold poster', 'Soft note']
export const DEMO_KIT = { colors: ['#e11d48', '#15803d', '#fbbf24'], font: 'Anton' }
const POSTER: Look = { font: DEMO_KIT.font, accent: DEMO_LOOK.accent, paper: '#fff7ed' }
/** The demo carousel's cover as the look scene steps through it: its own style, the second style, then the brand color. */
export const LOOK_SLIDES = [DEMO_LOOK, POSTER, { ...POSTER, accent: DEMO_KIT.colors[0] }].map((look) => restyle(DEMO_CAROUSEL.slides[0], look))

const PLATFORMS: Platform[] = ['instagram', 'tiktok', 'facebook']
export const DEMO_CAPTION = '4 pasta mistakes, and how to fix each one. Save this for your next pasta night.'

// Local times, so the calendar shows the same days and hours in every time zone.
const at = (date: number, hour: number) => new Date(2026, 11, date, hour)
function post(id: string, caption: string, when: Date, status: PostStatus, slides = 1): PostView {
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
      accountName: DEMO_HANDLE,
      avatarUrl: null,
      status: status === 'published' ? 'published' : 'scheduled',
      format: null,
      permalink: null,
      errorCode: null,
    })),
  }
}

/** The calendar scene's week: two posts that went out, and the carousel the scene schedules. */
export const DEMO_WEEK = {
  start: at(21, 0),
  posted: [post('demo-posted-1', 'Sunday meal prep in 20 minutes', at(21, 18), 'published'), post('demo-posted-2', 'The only focaccia recipe you need', at(23, 12), 'published')],
  scheduled: post('demo-scheduled', DEMO_CAPTION, at(24, 9), 'scheduled', DEMO_CAROUSEL.slides.length),
}

/** The agent scene's chat: what the creator asks, the tools the agent calls, and its answer. */
export const DEMO_AGENT = {
  request: 'Turn my latest video into a carousel and schedule it for Thursday at 9.',
  tools: ['list_convertible_posts', 'create_carousel', 'schedule_post'],
  reply: 'Done. Your carousel goes out Thursday at 9:00 AM on Instagram, TikTok and Facebook.',
}

export const SETUP_STEPS = ['About you', 'Your brand', 'Your accounts']
