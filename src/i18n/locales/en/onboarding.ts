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

  brandTitle: 'Name your brand',
  brandManagerSubtitle: 'Name the first creator or brand you manage.',
  brandSubtitle: `This is what ${siteConfig.name} makes content for.`,
  brandName: 'Brand name',
  brandMoreLater: 'You can add more brands later.',
  brandTaken: 'You already have a brand called {name}.',

  connectTitle: "Connect {brand}'s accounts",
  connectSoon: 'Account connections are coming soon.',
  connectSkip: 'Skip for now',

  agentTitle: 'Connect your AI agent',
  agentHelp: 'Trouble connecting? Email <link>{email}</link>',
} as const
