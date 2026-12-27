import { siteConfig } from '#/lib/site'

// The public metrics page at /open.
export default {
  pageTitle: `Open metrics | ${siteConfig.name}`,
  heading: `${siteConfig.name}, in the open`,
  description: `The numbers behind ${siteConfig.name}, refreshed once a day.`,
  crumb: '/ open',
  getStarted: 'Get started',
  seeLink: 'See our open metrics',
  updated: 'Updated {ago}',

  signups: 'Creators signed up',
  sinceLaunch: 'Since launch on {date}',
  payingCustomers: 'Paying customers',
  revenue: '{amount} in monthly recurring revenue',
  mcpCalls: 'MCP calls',
  mcpCallsBy: 'By creators’ AI agents',
  posts: 'Posts published',
  carousels: 'Carousels designed',
  byCreators: { one: 'By {number} creator', other: 'By {number} creators' },
  activeCreators: 'Active creators',
  lastSevenDays: 'In the last 7 days',
  autoReplies: 'Comments auto-replied',
  inTesting: 'In testing',
  allOwnAccount: 'All on Thomas’s own account',
  someOwnAccount: '{number} on Thomas’s own account',

  signupsPerDay: 'Sign-ups per day',
  carouselsPerDay: 'Carousels designed per day',
  activeCreatorsPerDay: 'Active creators per day',
  autoRepliesPerDay: 'Comments auto-replied per day',
  dayValue: '{date}: {value}',
} as const
