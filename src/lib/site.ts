// Single place for product name and marketing copy, so branding can change without touching pages.
const name = 'glendy'

export const siteConfig = {
  name,
  url: 'https://glendy.ai',
  company: 'YK Labs LLC',
  contactEmail: 'support@yorby.ai',
  tagline: 'Double your views for zero additional work.',
  description: `${name} turns every TikTok or Instagram video you post into a carousel. Two posts for the price of one, reaching two different crowds.`,
} as const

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
    // The headline renders as lead + middle + punch, so each part can carry its own emphasis.
    headline: { lead: 'Double', middle: ' the amount of views for ', punch: 'zero additional work.' },
    subhead: `${name} automatically turns every video you post into a carousel. Same idea, a second post, a whole new crowd.`,
    cta: 'Double my views',
    secondary: 'See how it works',
  },
  split: {
    label: `A real TikTok next to the carousel ${name} made from it, which you can swipe through.`,
    video: 'Post 1 · your video',
    carousel: `Post 2 · made by ${name}`,
  },
  how: {
    title: 'How it works',
    panelLabel: 'Step',
    steps: [
      {
        title: 'Pick a video',
        body: 'Connect TikTok or Instagram and your posts are already there. Pick one, new or an old banger, and a style for the slides.',
        demo: 'Try it: a video picker with made-up posts',
      },
      {
        title: `Watch ${name} design it`,
        body: `${name} listens to what you said, plans the story, then designs the slides one by one. It checks each slide and fixes what looks off.`,
        demo: `${name} designing a made-up carousel, "4 pasta mistakes", slide by slide, with its notes on the left`,
      },
      {
        title: 'Tweak it, then post',
        body: 'Change any word or layer in the editor. Then export the slides at 1080×1350, sized for TikTok and Instagram.',
        demo: 'A finished made-up carousel to swipe through',
      },
    ],
  },
  // The question people ask after the demos, in Thomas's words.
  buildIt: {
    title: 'Can’t AI just build this for me?',
    answer: 'It could, but it still takes time to build it all out from scratch.',
    detail:
      'Don’t worry, our app is entirely open source, so once we launch you can hand it off to your favorite AI agent and it can build off of the foundation we built if you want to customize the features.',
  },
  founder: {
    heading: 'Hi, I’m Thomas',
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
  final: {
    title: 'Your next video is already two posts.',
    body: `Connect your account and let ${name} make the carousel.`,
    cta: 'Double my views',
  },
}
