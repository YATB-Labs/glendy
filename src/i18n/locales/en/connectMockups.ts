import { siteConfig } from '#/lib/site'

// The three mockups of onboarding's connect step on /dev/onboarding-connect. The one picked moves to ./onboarding.
export default {
  // What connecting an account unlocks. Also the goals of the third mockup.
  posts: 'See all your posts and stats',
  postsDetail: 'Views, likes and comments, for you and your AI agent.',
  convert: 'Turn posted videos into carousels',
  convertDetail: 'Pick a video from your account. Nothing to upload.',
  publish: 'Publish and schedule posts',
  publishDetail: 'Carousels, photos and videos, from one calendar.',
  replies: 'Auto-reply to comments',
  repliesDetail: 'A reply and a private message, on Instagram.',
  beta: 'Beta',

  optional: 'Optional. You can also do this later on the Posts page.',
  worksWithout: 'Carousels from scratch, uploads, styles and your brand kit work without an account.',
  onlyWhenAsked: `${siteConfig.name} posts only when you press Post, schedule it, or have your AI agent do it.`,
  disconnectAnytime: 'Disconnect anytime on the Posts page.',
  hintTiktok: `Until TikTok approves ${siteConfig.name}, it can post only to private accounts.`,
  hintInstagram: 'Needs a Creator or Business account.',
  hintFacebook: 'For Pages, not personal profiles.',

  unlocksTitle: 'What connecting unlocks',
  unlocked: 'Unlocked',
  locked: 'Not unlocked yet',
  mustI: 'Do I have to connect?',
  mustIAnswer: 'No. Carousels from scratch, uploads, styles and your brand kit work without an account.',
  willItPost: `Will ${siteConfig.name} post without asking?`,
  willItPostAnswer: 'No. It posts only when you press Post, at a time you schedule, or when an AI agent you connected does it for you.',
  repliesFollowRules: 'Auto replies follow only the rules you turn on.',
  whatAccess: 'What access does it ask for?',
  whatAccessPicker: 'On TikTok and Instagram, you choose, and it never requests what you leave off. Facebook Pages always ask for viewing and publishing.',
  whatAccessFixed: 'To view your posts and to publish for you. The platform shows the full list before you agree.',
  canIUndo: 'Can I undo it?',
  canIUndoAnswer: `Yes. On the Posts page, open Accounts and choose Disconnect. ${siteConfig.name} deletes its access at once. Imported posts stay stored until you ask us to delete them.`,

  previewTitle: 'What you get',
  previewExample: 'Example',
  previewNeeds: 'Uses “{feature}”.',
  previewVideoOne: '3 pasta myths',
  previewVideoTwo: 'One-pan dinner',
  previewVideoThree: 'Knife skills',
  previewVideoFour: 'Market haul',
  previewVideoFive: 'Fluffy rice',
  previewVideoSix: 'Freezer tips',
  previewComment: 'Recipe please!',
  previewReply: 'Sent! Check your messages.',
  previewMessage: 'Here is the full recipe:',

  goalsTitle: `What should ${siteConfig.name} help with?`,
  goalsSubtitle: 'Pick any. Each one uses a connected account.',
  goalsConnect: 'Connect where you post',
  // {features} is a list of feature names, such as “View posts and Publish posts”.
  asksFor: 'Asks for: {features}',
  leavesOff: 'Leaves off: {features}',
} as const
