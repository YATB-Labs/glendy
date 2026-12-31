import { siteConfig } from '#/lib/site'

export default {
  pageTitle: 'Welcome',
  notYou: 'Not you? Log out',
  stepOf: 'Step {step} of {total}',
  saveFailed: 'Could not save. Try again.',

  youTitle: `Welcome to ${siteConfig.name}`,
  yourName: 'Your name',
  useCaseQuestion: 'Who are you making content for?',
  useCaseCreator: 'Myself',
  useCaseCreatorHint: "I'm the creator",
  useCaseManager: 'Creators or brands I manage',
  useCaseManagerHint: 'Agency or manager',
  referralQuestion: `How did you hear about ${siteConfig.name}?`,
  referralPlaceholder: 'Choose one',
  referralSearch: 'Google or another search engine',
  referralFriend: 'A friend or colleague',
  referralPodcast: 'A podcast or newsletter',
  referralOther: 'Somewhere else',
  referralDetail: 'Where? (optional)',
  productUpdates: "email me tips and product updates (we promise it's actually helpful and not spam 😭)",

  brandTitle: 'Name your brand',
  brandManagerSubtitle: 'Name the first creator or brand you manage.',
  brandSubtitle: `This is what ${siteConfig.name} makes content for.`,
  brandName: 'Brand name',
  brandMoreLater: 'You can add more brands later.',
  brandTaken: 'You already have a brand called {name}.',

  connectTitle: "Connect {brand}'s accounts",
  connectLater: 'Optional. You can also do this later on the Accounts page.',
  connectHintTiktok: `Until TikTok approves ${siteConfig.name}, it can post only to private accounts.`,
  connectHintInstagram: 'Needs a Creator or Business account.',
  connectHintFacebook: 'For Pages, not personal profiles.',
  connectSoon: 'Account connections are coming soon.',
  connectSkip: 'Skip for now',

  // The badge on the connect step, and what it opens: what connecting an account is for.
  whyQuestion: 'Do I have to connect my account?',
  whyAnswer: "You don't <em>have</em> to, but here's what you get if you do",
  whyPosts: 'See all your posts and stats',
  whyPostsDetail: 'Views, likes and comments, for you and your AI agent.',
  whyConvert: 'Turn posted videos into carousels',
  whyConvertDetail: 'Pick a video from your account. Nothing to upload.',
  whyPublish: 'Publish and schedule posts',
  whyPublishDetail: 'Carousels, photos and videos, from one calendar.',
  whyReplies: 'Auto-reply to comments',
  whyRepliesDetail: 'A reply and a private message, on Instagram.',
  whyBeta: 'Beta',
  whyInControl: 'I post only when you press Post, schedule it, or have your AI agent do it. Disconnect anytime on the Accounts page.',
  whyInControlReplies:
    'I post only when you press Post, schedule it, or have your AI agent do it. Auto replies follow only the rules you turn on. Disconnect anytime on the Accounts page.',

  agentTitle: 'Connect your AI agent',
  agentHelp: 'Trouble connecting? Email <link>{email}</link>',
} as const
