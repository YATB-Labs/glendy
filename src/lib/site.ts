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
  company: (VITE_PUBLIC_COMPANY || 'Example Company') as string,
  contactEmail: (VITE_PUBLIC_CONTACT_EMAIL || 'support@example.com') as string,
  tagline: 'Double your views for zero additional work.',
  description: `${name} turns every TikTok or Instagram video you post into a carousel. Two posts for the price of one, reaching two different crowds.`,
  title: `${name} | Make beautiful carousels for social media`,
} as const

/** Thomas's headshot, in R2 (src/routes/site.$.ts). Its bytes are cached as immutable, so a new photo needs a new key. */
export const founderPhoto = '/site/founder/thomas.jpg'

// Thomas's followers and videos on each platform, rounded down so they stay true as he grows. On December 2, 2026 his
// public profiles showed 202.1K TikTok followers and 825 videos, 210K YouTube subscribers and 495 videos, and 133K
// Instagram followers; he puts his Instagram posts at about 700.
const founderCounts = {
  tiktok: { followers: 200_000, videos: 800 },
  youtube: { followers: 200_000, videos: 400 },
  instagram: { followers: 130_000, videos: 700 },
}

/** Copy for the public landing page at `/`, top to bottom. */
export const landingCopy = {
  hero: {
    headline: 'Double the amount of views for zero additional work.',
    subhead: `${name} turns every video you post into a carousel. Same idea, a second post, a whole new crowd.`,
    secondary: 'See how it works',
    proof: `Built by YourAverageTechBro, a creator with ${Math.floor(Object.values(founderCounts).reduce((sum, c) => sum + c.followers, 0) / 100_000) * 100}K+ followers`,
  },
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
    panelLabel: 'Step',
    steps: [
      {
        title: 'Pick a video',
        body: 'Connect TikTok or Instagram and your posts are already there. Pick one, new or an old banger, and a style for the slides.',
        demo: 'Try it: a video picker with Thomas’s latest TikTok videos',
      },
      {
        title: `Watch ${name} design it`,
        body: `${name} listens to what you said, plans the story, then designs the slides one by one. It checks each slide and fixes what looks off.`,
        demo: `${name} designing a carousel from one of Thomas’s videos, slide by slide, with its notes on the left`,
      },
      {
        title: 'Tweak it, then post',
        body: 'Change any word or layer in the editor. Then export the slides at 1080×1350, sized for TikTok and Instagram.',
        demo: 'The finished carousel to swipe through',
      },
    ],
  },
  // The question people ask after the demos, in Thomas's words.
  buildIt: {
    title: 'Can’t AI just build this for me?',
    answer: 'It could, but it still takes time to build it all out from scratch.',
    detail:
      'Don’t worry, our app is entirely open source, so once we launch you can hand it off to your favorite AI agent and it can build on top of the foundation we built if you want to customize the features.',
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
  waitlist: {
    // Who the confirmation email is from and signed by.
    sender: 'YourAverageTechBro',
    label: 'Email',
    placeholder: 'you@example.com',
    cta: 'Join the waitlist',
    joined: `You're on the list! We just sent you a hello from ${name}.`,
    errors: {
      rate_limited: 'Too many tries from here. Wait a minute and try again.',
      captcha_failed: "We couldn't confirm you're human. Reload the page and try again.",
      failed: "That didn't go through. Check your connection and try again.",
    },
  },
  final: {
    title: 'Ready to get started?',
  },
}
