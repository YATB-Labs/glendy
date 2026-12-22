// The welcome story a new user sees before onboarding's first step (docs/onboarding-story.md): its screens, and the
// data its scenes add to the showcase's posts and carousel (src/server/showcase/), which the scenes run the app's components on.
import { HANDOFF_AGENTS } from '#/lib/agent-handoff'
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
    shows: `Claude, ChatGPT, Claude Code and Codex CLI. Each, connected to ${siteConfig.name}, makes a carousel from a video, and the carousel opens in ${siteConfig.name} beside the chat.`,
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

/** The look scene's second and third styles, and brand kit, all invented. The first style is the carousel's own. */
export const DEMO_STYLES = ['Bold poster', 'Soft note']
export const DEMO_KIT: { colors: string[]; font: FontName } = { colors: ['#e11d48', '#15803d', '#fbbf24'], font: 'Anton' }

/** The slide the look scene restyles: the last with an accent to recolor, since a closing slide is mostly type. Else the first. */
export const lookSlideOf = (slides: Slide[]) => [...slides].reverse().find((s) => accentOf(s)) ?? slides[0]

/** A slide as the look scene steps through it: as made, in the second style's font, then with the brand color. */
export const lookSlides = (slide: Slide) => [slide, restyle(slide, { font: DEMO_KIT.font, accent: null }), restyle(slide, { font: DEMO_KIT.font, accent: DEMO_KIT.colors[0] })]

const PLATFORMS: Platform[] = ['instagram', 'tiktok', 'facebook']

// Local times, so the calendar shows the same days and hours in every time zone. The week itself is invented.
const at = (date: number, hour: number) => new Date(2026, 11, date, hour)
/** `coverId` is the showcase post whose cover the scene draws for it. */
function post(id: string, handle: string, caption: string, when: Date, status: PostStatus, slides = 1, coverId: string | null = null): PostView {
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
    cover: { mediaId: coverId, kind: slides > 1 ? 'image' : 'video', exportId: null },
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
export function demoWeek(carousel: { title: string; handle: string; slides: number }, posted: { id: string; caption: string | null }[]) {
  return {
    start: at(21, 0),
    posted: posted.slice(0, 2).map((p, i) => post(`demo-posted-${i}`, carousel.handle, p.caption ?? '', at(21 + i * 2, 18), 'published', 1, p.id)),
    scheduled: post('demo-scheduled', carousel.handle, carousel.title, at(24, 9), 'scheduled', carousel.slides),
  }
}

/** The scratch scene's topic, as a creator would type one. */
export const DEMO_TOPIC = 'AI agents that handle the annoying parts of life'

/**
 * The agent scene's job: what the creator asks, the tools of the MCP server (src/server/mcp/tools.ts) the agent calls,
 * with `frame` once per slide, and its answer.
 */
export const DEMO_AGENT = {
  request: (style: string | null) => `Turn my top video this month into a carousel${style ? ` in my ${style} style` : ''}.`,
  tools: ['list_convertible_posts', 'get_style', 'create_carousel'],
  frame: 'create_frame',
  /** Where the carousel opens in the browser beside the chat. */
  address: `${new URL(siteConfig.url).host}/carousels/d15b6a7c-58bf-403f-948f-ff08df137cb4`,
  reply: (slides: number) => `Your carousel is ready: ${slides} slides in your style. It is open in ${siteConfig.name} to edit or post.`,
}

/**
 * How the agent scene's window is dressed as each agent a creator can pair. These are other products' colors and
 * wording, so they are data here and never brand tokens. `tool` is how the agent shows a call to one of our tools.
 */
export type AgentSkin = {
  id: keyof typeof HANDOFF_AGENTS
  label: string
  mark: 'claude' | 'openai'
  kind: 'app' | 'terminal'
  /** The window's title, and the composer's placeholder. */
  title: string
  placeholder: string
  /** A terminal's banner, prompt sign and the hint under its prompt. */
  banner?: string
  prompt?: string
  hint?: string
  tool: (name: string) => string
  /** The window's font, and the one the agent's answer is set in. */
  font: string
  voice: string
  colors: { window: string; bar: string; line: string; text: string; muted: string; bubble: string; field: string; accent: string; onAccent: string; mark: string; ok: string }
}

const SANS = 'ui-sans-serif, system-ui, sans-serif'
const SERIF = "ui-serif, Georgia, 'Times New Roman', serif"
const MONO = "ui-monospace, 'SF Mono', Menlo, Consolas, monospace"

export const AGENT_SKINS: AgentSkin[] = [
  {
    id: 'claude',
    label: HANDOFF_AGENTS.claude.label,
    mark: 'claude',
    kind: 'app',
    title: 'Claude',
    placeholder: 'Reply to Claude',
    tool: (name) => name,
    font: SANS,
    voice: SERIF,
    colors: { window: '#faf9f5', bar: '#f0eee6', line: '#dedcd1', text: '#141413', muted: '#73726c', bubble: '#f0eee6', field: '#ffffff', accent: '#d97757', onAccent: '#ffffff', mark: '#d97757', ok: '#73726c' },
  },
  {
    id: 'chatgpt',
    label: HANDOFF_AGENTS.chatgpt.label,
    mark: 'openai',
    kind: 'app',
    title: 'ChatGPT',
    placeholder: 'Ask anything',
    tool: (name) => `Called ${name}`,
    font: SANS,
    voice: SANS,
    colors: { window: '#ffffff', bar: '#f9f9f9', line: '#e5e5e5', text: '#0d0d0d', muted: '#6e6e6e', bubble: '#f4f4f4', field: '#ffffff', accent: '#0d0d0d', onAccent: '#ffffff', mark: '#0d0d0d', ok: '#6e6e6e' },
  },
  {
    id: 'claudeCode',
    label: HANDOFF_AGENTS.claudeCode.label,
    mark: 'claude',
    kind: 'terminal',
    title: 'claude',
    placeholder: '',
    banner: 'Welcome to Claude Code',
    prompt: '>',
    hint: '? for shortcuts',
    tool: (name) => `${siteConfig.name} - ${name} (MCP)`,
    font: MONO,
    voice: MONO,
    colors: { window: '#1a1918', bar: '#2b2a27', line: '#4a4844', text: '#edebe3', muted: '#9c9a92', bubble: '#1a1918', field: '#1a1918', accent: '#d97757', onAccent: '#1a1918', mark: '#d97757', ok: '#4eba65' },
  },
  {
    id: 'codex',
    label: HANDOFF_AGENTS.codex.label,
    mark: 'openai',
    kind: 'terminal',
    title: 'codex',
    placeholder: 'Ask Codex to do anything',
    banner: 'OpenAI Codex',
    prompt: '›',
    hint: '? for shortcuts',
    tool: (name) => `Called ${siteConfig.name}.${name}`,
    font: MONO,
    voice: MONO,
    colors: { window: '#0d0d0d', bar: '#1f1f1f', line: '#3a3a3a', text: '#ededed', muted: '#8f8f8f', bubble: '#1f1f1f', field: '#1f1f1f', accent: '#ededed', onAccent: '#0d0d0d', mark: '#ededed', ok: '#3dd68c' },
  },
]

export const SETUP_STEPS = ['About you', 'Your brand', 'Your accounts', 'Connect your AI']

/** The app's sidebar as the desktop scenes draw it: the labels of NAV in src/routes/_app.tsx. */
export const DEMO_NAV = ['Content calendar', 'Posts', 'Carousels', 'Carousel Styles', 'Uploads', 'Brand kit', 'MCP'] as const

/** The agent scene's job at one beat: which agent the window is dressed as, and how far the chat and the carousel have come. */
export type AgentJob = {
  skin: AgentSkin
  asked: boolean
  calls: { name: string; state: 'waiting' | 'running' | 'done' }[]
  replied: boolean
  /** Whether the carousel is open in the browser, and how many of its slides have landed there. */
  opened: boolean
  landed: number
}

/**
 * The agent scene's beats, and the job at each. It runs once in the first agent's window: the request on beat 1, then
 * each call under way for a beat and done on the next, the carousel opening once it is created and a slide landing as
 * each frame is, then the answer. The finished job then shows in each other agent's window, and the last one holds.
 */
export function agentJob(slides: number) {
  const names = [...DEMO_AGENT.tools, ...Array.from({ length: slides }, () => DEMO_AGENT.frame)]
  const framesFrom = 2 + DEMO_AGENT.tools.length
  const repliedOn = 2 + names.length
  return {
    ms: [500, 1000, ...names.map(() => 650), 2400, ...AGENT_SKINS.slice(2).map(() => 1700)],
    at: (beat: number): AgentJob => ({
      skin: AGENT_SKINS[Math.max(0, Math.min(AGENT_SKINS.length - 1, beat - repliedOn))],
      asked: beat >= 1,
      calls: names.map((name, i) => ({ name, state: beat > 2 + i ? 'done' : beat === 2 + i ? 'running' : 'waiting' })),
      replied: beat >= repliedOn,
      opened: beat >= framesFrom,
      landed: Math.max(0, Math.min(slides, beat - framesFrom)),
    }),
  }
}
