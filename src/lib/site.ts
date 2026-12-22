// Single place for product name and marketing copy, so branding can change without touching pages.
const name = 'glendy'

// Who runs this deployment, from the build's environment (.env.example). A deploy fails without them
// (scripts/deploy-config.ts), so the fallbacks are only ever seen locally. Node scripts import this file too, and have
// no import.meta.env.
const { VITE_PUBLIC_SITE_URL, VITE_PUBLIC_COMPANY, VITE_PUBLIC_CONTACT_EMAIL } = import.meta.env ?? {}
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
const thousands = (n: number) => `${n / 1000}K`

/** Copy for the public landing page at `/`, top to bottom. */
export const landingCopy = {
  hero: {
    // The agent's name cycles in a pill with its logo (public/agents/); screen readers get `label`.
    headline: { lead: 'Make beautiful carousels', with: 'with', agents: ['Claude', 'ChatGPT', 'Gemini', 'Cursor', 'Muse', 'Grok', 'Antigravity'], label: 'Make beautiful carousels with your AI agent' },
    subhead: `${name} connects to the AI subscription you already pay for and supercharges it with the ability to make stunning carousels to post on social media.`,
    secondary: 'See how it works',
    proof: `Built by YourAverageTechBro, a creator with ${thousands(founderCounts.tiktok.followers)} followers on TikTok, ${thousands(founderCounts.instagram.followers)} on Instagram, and ${thousands(founderCounts.youtube.followers)} subscribers on YouTube`,
    board: `A ${name} board with two carousels from YourAverageTechBro’s How to Become an AI-Native Dev series, a row each, where Claude, ChatGPT and Cursor design both at once, each with its own colored pointer.`,
  },
  // The welcome story's (src/components/welcome-scenes*.tsx) words for the video, the build and the finished carousel.
  heroArt: {
    label: `Thomas's TikTok, ${name} designing a carousel from it, and the finished carousel to swipe through.`,
    video: 'Your video',
    videoNote: 'Posted like always',
    build: `${name} converts it to a carousel`,
    buildDemo: `${name} designing the carousel from the video, slide by slide, its cursor drawing each layer.`,
    carousel: `The carousel ${name} made`,
    carouselNote: 'A second post, ready to go',
  },
  how: {
    title: 'How it works',
    steps: [
      {
        title: 'Connect your agent',
        body: `${name} plugs into your existing AI app.`,
        demo: `The AI apps ${name} works with drifting past, and ${name}’s server URL to copy`,
      },
      {
        title: 'Convert an existing video to a carousel or create one from scratch',
        body: 'Pick one of your videos, or start with just an idea.',
        demo: 'Start from scratch, then your videos, with one picked and a Make a carousel button',
      },
      {
        title: 'Pick a style',
        body: 'Start from one of ours or create your own personal style.',
        demo: 'Your styles, each with its first slides, one picked',
      },
      {
        title: 'Create carousels using natural language',
        body: 'Ask for changes in your own words and watch every slide come together.',
        demo: 'A board where Claude, ChatGPT and Cursor build a carousel as different AI agents ask for changes',
      },
      {
        title: 'We post it for you',
        body: 'Post now, or schedule it for later.',
        demo: 'A carousel post beside a share card with Instagram and Facebook picked and TikTok coming soon, posting now, then scheduling for Tuesday at 9:00 AM',
      },
    ],
    // Words inside the step demos.
    picker: { scratch: 'Start from scratch', make: 'Make a carousel' },
    styles: { yours: 'Yours' },
    asks: [
      'Make the hook punchier',
      'Add a slide on how verification skills work',
      'Use my YATB style for the swipe pill',
      'Swap the cover photo for one at my desk',
      'Cut it to 6 slides',
      'Make the takeaway slide bigger',
      'End on a follow CTA',
    ],
    share: {
      postTo: 'Post to',
      now: 'Post now',
      later: 'Schedule',
      // TikTok posting waits on TikTok's app review.
      soon: 'Soon',
      days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      day: 'Tue',
      time: '9:00 AM',
      schedule: 'Schedule for Tue 9:00 AM',
      posted: 'Posted to Instagram and Facebook',
      scheduled: 'Scheduled for Tuesday · 9:00 AM',
    },
  },
  features: {
    title: 'Everything your agent needs',
    cards: {
      board: { title: 'A board you share', body: 'Your agent works on the same board you do. Drag, align and restyle any layer, with your brand colors and fonts.' },
      styles: { title: 'Your carousel styles', body: `${name} learns your style tastes and gets better the more you use it.` },
      uploads: { title: 'A library for all your media uploads', body: 'Your photos and videos, searchable. Pick a few and make a carousel, or let your agent send files straight from its computer.' },
    },
    board: {
      demo: 'A slide beside a chat with Claude: you ask for a punchier headline and Claude rewrites it on your board, then you move the photo and Claude sees it',
      kicker: 'THE PROBLEM',
      before: 'AI writes code fast. You test it slow.',
      after: ['AI ships in minutes.', 'You test for hours.'],
      ask: 'Make the headline punchier',
      tool: 'update_frame',
      saw: 'I see you moved the photo down. Want it cropped tighter?',
    },
    soon: {
      badge: 'Coming soon',
      title: 'Comment auto-replies',
      body: 'Answer Instagram comments with a reply or a DM, on their own.',
      demo: 'An Instagram post asking people to comment SKILL. Someone comments SKILL, the account replies to the comment and sends them a DM',
      caption: ['Comment', 'SKILL', 'and I’ll DM you my verification skill'],
      comment: 'this is so good 🔥',
      reply: 'Sent! Check your DMs 📩',
      dm: 'Here’s the verification skill I promised 👇',
    },
  },
  pricing: {
    title: 'Our Pricing',
    nav: 'Pricing',
    cta: 'Get started free',
    agentsLabel: 'Works with',
    // The monthly plan (src/server/billing/call-plan.ts): any number of units, each $20/mo for 1,000,000 calls.
    tiers: [
      {
        id: 'free',
        name: 'Free',
        price: 'Free',
        per: 'forever',
        calls: '100',
        callsPer: 'external agent calls a week',
        note: null,
      },
      {
        id: 'monthly',
        name: 'Monthly',
        price: '$20',
        per: '/ mo',
        calls: '1,000,000',
        callsPer: 'external agent calls a month',
        note: 'Enough to create 10,000 to 20,000 carousels',
      },
    ],
  },
  // The question people ask after the demos, in Thomas's words.
  buildIt: {
    title: `Want to use ${name} for free?`,
    answer: 'Feel free to do so. We’re 100% open source.',
    body: `Creators should be able to own and customize their tools. Point your AI agent at our repo and it can set up your own copy of ${name}, with every feature, free forever. If you ever hear someone talking about building their own carousel tool from scratch, tell them to build on top of ${name}.`,
    star: 'Star on GitHub',
    hosted: 'Rather not run a server? Use ours free',
  },
  faq: {
    title: 'Questions',
    nav: 'FAQ',
    items: [
      { q: `What is ${name}?`, a: 'A social media tool that your own AI agent drives. Connect Claude, ChatGPT, Cursor or another agent that supports MCP, and it designs every slide on a board you can edit. Then you post the carousel or schedule it.' },
      { q: 'Do I need an existing AI subscription?', a: `Yes. ${name} works through the agent you already use and doesn’t include one of its own.` },
      { q: `Which AI agents work with ${name}?`, a: 'Any agent that supports remote MCP servers, including Claude, ChatGPT, Gemini and Cursor.' },
      { q: 'How do I connect my agent?', a: `Copy your MCP URL from the MCP page in ${name} and add it to your agent. In Claude Code, run the claude mcp add command shown on that page.` },
      { q: 'Can I edit what my agent makes?', a: 'Yes. You and your agent work on the same board, so you can drag, align and restyle any layer with your brand’s colors and fonts.' },
      { q: 'What counts as an external agent call?', a: `Each tool call your agent makes to ${name}. Failed calls don’t count.` },
      { q: 'How many carousels can I make for free?', a: '100 calls a week is usually enough for 1 or 2 carousels, depending on how much your agent does for each one. Every feature is included, with no watermarks.' },
      { q: 'When do free calls reset?', a: 'Every Monday at 00:00 UTC. Your 100 free calls are shared across all your brands.' },
      { q: 'What happens when I run out?', a: 'Your agent’s calls are refused until the Monday reset. Upgrade to Monthly to keep going.' },
      { q: 'How does the Monthly plan work?', a: '$20 a month buys 1,000,000 calls, enough for 10,000 to 20,000 carousels. Each extra $20 adds another 1,000,000 calls.' },
      { q: 'Can I cancel anytime?', a: 'Yes. Cancel the Monthly plan at any time, and it runs until the end of the month you paid for.' },
      { q: 'Where can I post?', a: 'Instagram and Facebook, right away or on a schedule. TikTok is coming soon.' },
      { q: 'Can I download my carousels instead?', a: 'Yes. Export a carousel and post it anywhere you like.' },
      { q: `Does ${name} reply to comments?`, a: 'Not yet. Comment auto-replies are coming soon.' },
      { q: `Is ${name} open source?`, a: `Yes. You can run your own copy of ${name} for free, with every feature.` },
      { q: 'Who owns my carousels?', a: 'You do. Your carousels, uploads and styles belong to you.' },
      { q: `What can ${name} access on my social accounts?`, a: 'Only what it needs to post for you and read your posts. You can disconnect an account at any time.' },
    ],
  },
  founder: {
    heading: 'Hi, I’m Thomas',
    nav: 'Who’s building it',
    counts: founderCounts,
    profiles: {
      tiktok: 'https://www.tiktok.com/@youraveragetechbro',
      youtube: 'https://www.youtube.com/@YourAverageTechBro',
      instagram: 'https://www.instagram.com/youraveragetechbro/',
    },
    // Thomas's own words.
    paragraphs: [
      'I’m a tech content creator who has made over 1,000 videos across TikTok, Instagram, and YouTube, so I know the pain points of being a creator.',
      `I originally built ${name} to make my life as a creator easier, and now I want to grow ${name} into the best creator tool that is open and affordable.`,
      `That’s why I’m building ${name} to be fully open source, so you can own your own data and run everything yourself.`,
      'We’re starting off with the video to carousel tool, but we’ve got big plans to recreate every single tool a creator needs to run their business.',
      'Hope you enjoy!',
    ],
    byline: 'Thomas (YourAverageTechBro)',
  },
  // Sign-ups are open: every call to action goes to /signup.
  cta: { start: 'Get started free', signup: 'Get started', login: 'Log in' },
  final: {
    title: 'Ready to get started?',
  },
}
