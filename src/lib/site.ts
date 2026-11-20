// Single place for product name and marketing copy, so branding can change without touching pages.
const name = 'Glendy'

export const siteConfig = {
  name,
  url: 'https://glendy.ai',
  company: 'YK Labs LLC',
  contactEmail: 'support@yorby.ai',
  tagline: 'Double your views for zero additional work.',
  description: `${name} turns every TikTok or Instagram video you post into a carousel. Two posts for the price of one, reaching two different crowds.`,
} as const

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
    label: 'One video becomes two posts: the original video and a swipeable carousel.',
    video: 'Post 1 · your video',
    carousel: `Post 2 · made by ${name}`,
    slideTitle: '5 things I wish I knew',
  },
  how: {
    title: 'How it works',
    intro: 'Three steps, and you only really do the first one.',
    panelLabel: 'Step',
    // Shown in each step's art slot until its illustration exists.
    artPlaceholder: 'Illustration goes here',
    steps: [
      { title: 'Connect your account', body: `Link TikTok or Instagram. ${name} pulls in the videos you've already posted.` },
      { title: 'Pick a video', body: 'Your newest post, or an old banger that deserves a second life.' },
      { title: 'Post your carousel', body: `${name} turns the video into swipeable slides. Give them a look, then post.` },
    ],
  },
  why: {
    title: 'Why it works',
    intro: "You're not making more content. You're letting the content you already made travel further.",
    panelLabel: 'Reason',
    wave: {
      title: 'Carousels are having a moment',
      body: 'TikTok and Instagram are pushing swipeable posts, and right now carousels pull way more engagement than videos.',
    },
    twoForOne: {
      title: 'Two posts for the price of one',
      body: 'You did the hard part once: the idea, the script, the shoot. Now it shows up in the feed twice.',
    },
    pockets: {
      title: 'New pockets of people',
      body: 'The internet is infinitely big. People who watch and people who swipe are often different crowds, so the same idea as a video and a carousel reaches people the other one never would.',
      watchers: 'Watchers',
      swipers: 'Swipers',
    },
    autopilot: {
      title: 'Zero additional work',
      body: `${name} does the whole conversion for you, from your video to a carousel that's ready to post.`,
      toggle: 'Carousels on autopilot',
    },
  },
  // TODO(source): set this once there is a citable source for carousel engagement, for example
  // { value: '2×', label: 'more engagement on carousels than videos', source: 'Publisher, 2026', href: 'https://…' }.
  // The page shows it on the "having a moment" card only when it is set. Never ship an unsourced number.
  carouselStat: null as null | { value: string; label: string; source: string; href: string },
  proof: {
    title: 'Creators doubling up',
    // Placeholders until real creators say yes. The page badges each one as a placeholder.
    placeholderNote: "Placeholder. Real creator quotes go here once we've collected them.",
    quotes: [
      { quote: 'A short quote about posting carousels next to videos goes here.', who: 'Creator name', handle: '@handle' },
      { quote: 'A short quote about reaching people who never saw the video goes here.', who: 'Creator name', handle: '@handle' },
      { quote: 'A short quote about how little extra work it was goes here.', who: 'Creator name', handle: '@handle' },
    ],
  },
  final: {
    title: 'Your next video is already two posts.',
    body: `Connect your account and let ${name} make the carousel.`,
    cta: 'Double my views',
  },
}
