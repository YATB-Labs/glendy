import { siteConfig } from '#/lib/site'

export default {
  // The sheet that hands a video to the creator’s own agent.
  handoffEyebrow: 'Convert to carousel',
  handoffUntitled: 'Untitled video',
  handoffStyleNone: 'None',
  handoffStyleNoneDetail: 'Your agent picks a look that fits the video',
  handoffStyleNoneTopic: 'Your agent picks a look that fits the topic',
  handoffCopyPrompt: 'Copy prompt',
  handoffShowLess: 'Show less',
  handoffConnectFirst: `Connect ${siteConfig.name} to your AI app to get the prompt`,
  handoffCheckFailed: "Couldn't check your connected agents. Trying again…",

  // How to connect an agent, in onboarding, on the MCP page and in the sheet.
  connectPaste: 'Paste this prompt into your AI agent',
  connectWaiting: 'Waiting for your agent to connect…',
  connectChecking: 'Signed in. Waiting for your agent to run the connection check…',
  connectDone: `${siteConfig.name} is connected`,

  // The first-session prompt, after connecting in onboarding and on the MCP page.
  startTitle: `New to ${siteConfig.name}?`,
  startPaste: 'Paste this prompt into your chat to learn how to get started',

  // The MCP page.
  pageConnectTitle: 'Connect an agent',
  pageQuotaUsed: 'All {limit} free MCP calls used this week.',
  pageQuotaPlanBrands: 'Brands on a monthly plan keep working.',
  pageSubscribe: 'Subscribe',
  pageAgentsTitle: 'Connected agents',
  pageNoAgents: 'No agents connected yet',
  pageDisconnectFailed: "Couldn't disconnect agent. Try again in a moment.",
  pagePastePrompt: 'Paste this prompt into a new chat',
  pageShowAll: 'Show all',
  pageTutorialTitle: 'Video tutorial',
  pageTutorialVideo: `How to use ${siteConfig.name}`,
  pageTutorialSoon: 'Coming soon',
  pageUnlimitedPlan: 'Monthly plan · Unlimited MCP calls',
  pageUsage: '{used} / {limit} free MCP calls · Resets {date} UTC',
  pageAgentConnected: 'Connected {date}',
  pageAgentLastUsed: 'Last used {date}',
  pageDisconnect: 'Disconnect',
  pageDisconnecting: 'Disconnecting…',

  // The OAuth consent page, where the creator lets an agent in.
  consentHead: `Connect to ${siteConfig.name}`,
  consentInvalid: "Can't connect this app",
  consentTitle: 'Connect {client}',
  consentWants: `{client} wants access to your ${siteConfig.name} account.`,
  consentSignedInAs: 'Signed in as {email}',
  consentReturnsTo: 'Returns to {host}',
  consentRead: 'Read your brands, styles, uploads, and posts',
  consentEdit: 'Create, edit, export, and delete carousels and styles',
  consentUploads: 'Add and delete uploads',
  consentPublish: 'Publish and schedule posts to your connected accounts',
  consentTeam: 'Invite people, change roles, and see billing in teams you manage',
  consentReplies: 'Create, change, and delete your auto replies',
  consentAllow: 'Allow',
  consentConnecting: 'Connecting…',
  consentAllowFailed: "Couldn't complete authorization. Try again.",
  consentUnknownClient: 'Unknown MCP client. Ask your agent to reconnect.',
  consentBadRedirect: 'Redirect URL is not registered for this client.',
  consentBadRequest: "The app's request isn't valid. Ask your agent to reconnect.",
  consentBadScope: 'Requested scope is not supported.',
  consentBadTarget: 'Resource does not match this MCP server.',
  consentUnverified: 'Verify your email before connecting an agent.',
  consentCancelFailed: "Couldn't cancel authorization. Close this tab to abort.",
} as const
