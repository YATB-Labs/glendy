// Single place for product name and branding. The pages' words are in src/i18n/locales.
import { FREE_WEEKLY_MCP_LIMIT } from './billing.ts'

const name = 'glendy'

// Who runs this deployment, from the build's environment (.env.example). A deploy fails without them
// (scripts/deploy-config.ts), so the fallbacks are only ever seen locally. Node scripts import this file too, and have
// no import.meta.env.
const { VITE_PUBLIC_SITE_URL, VITE_PUBLIC_COMPANY, VITE_PUBLIC_CONTACT_EMAIL, VITE_PUBLIC_SUPPORT_EMAIL, VITE_PUBLIC_SUPPORT_BOOKING_URL, VITE_PUBLIC_OPEN_METRICS_SINCE } = import.meta.env ?? {}
const url: string = VITE_PUBLIC_SITE_URL || 'https://glendy.ai'

export const siteConfig = {
  name,
  // The app's name as registered with TikTok. App review needs the Privacy Policy and Terms to state it.
  appName: 'Glendy AI',
  url,
  host: new URL(url).host,
  repo: 'https://github.com/YATB-Labs/glendy',
  company: (VITE_PUBLIC_COMPANY || 'Example Company') as string,
  contactEmail: (VITE_PUBLIC_CONTACT_EMAIL || 'support@example.com') as string,
  /** Where the Support page sends people. Null, which hides the page, unless the deployment names both. */
  support: VITE_PUBLIC_SUPPORT_EMAIL && VITE_PUBLIC_SUPPORT_BOOKING_URL ? { email: VITE_PUBLIC_SUPPORT_EMAIL as string, bookingUrl: VITE_PUBLIC_SUPPORT_BOOKING_URL as string } : null,
  /**
   * The launch day (YYYY-MM-DD) that the public metrics at /open count from. Null turns the page and its job off. Only
   * glendy.ai has one without the variable, so that no other deployment publishes its numbers unasked.
   */
  openMetricsSince: ((VITE_PUBLIC_OPEN_METRICS_SINCE ?? (url === 'https://glendy.ai' ? '2026-12-22' : '')) || null) as string | null,
  tagline: 'Beautiful carousels from the AI you already pay for.',
  description: `${name} gives the AI subscription you already pay for a carousel studio. Connect Claude, ChatGPT, Codex or Cursor, watch it design every slide, then post or schedule it.`,
  title: `${name} | Make beautiful carousels for social media`,
  /** The "How to use" video on the MCP page: a YouTube, Vimeo or video file link. Null shows "Coming soon". */
  tutorialVideoUrl: 'https://www.youtube.com/watch?v=m3B72pSNXDY' as string | null,
} as const

/** Thomas's headshot, in R2 (src/routes/site.$.ts). Its bytes are cached as immutable, so a new photo needs a new key. */
export const founderPhoto = '/site/founder/thomas.jpg'

// Thomas's followers and videos on each platform, rounded down so they stay true as he grows. On December 2, 2026 his
// public profiles showed 202.1K TikTok followers and 825 videos, 210K YouTube subscribers and 495 videos, and 133K
// Instagram followers; he puts his Instagram posts at about 700. On December 20 he put Instagram at 140K.
const founderCounts = {
  tiktok: { followers: 200_000, videos: 800 },
  youtube: { followers: 200_000, videos: 400 },
  instagram: { followers: 140_000, videos: 700 },
}
/** The AI apps the landing page names, each with a logo in public/agents/. */
export const heroAgents = ['Claude', 'ChatGPT', 'Gemini', 'Cursor', 'Muse', 'Grok', 'Antigravity']

export const founder = {
  byline: 'Thomas (YourAverageTechBro)',
  counts: founderCounts,
  profiles: {
    tiktok: 'https://www.tiktok.com/@youraveragetechbro',
    youtube: 'https://www.youtube.com/@YourAverageTechBro',
    instagram: 'https://www.instagram.com/youraveragetechbro/',
  },
}

/** The plans' numbers (src/server/billing/call-plan.ts): any number of Monthly units, each $20/mo for 1,000,000 calls. A null price is free. */
export const pricingTiers = [
  { id: 'free', price: null, calls: FREE_WEEKLY_MCP_LIMIT },
  { id: 'monthly', price: '$20', calls: 1_000_000 },
] as const

/** What the landing page's shared-board demo writes on its slide: slide content, so English in every language. */
export const demoHeadline = { kicker: 'THE PROBLEM', before: 'AI writes code fast. You test it slow.', after: ['AI ships in minutes.', 'You test for hours.'] }
