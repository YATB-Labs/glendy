import { siteConfig } from '#/lib/site'

// The frame around /changelog and the What's new drawer. Entries are translated in content/changelog/<slug>/, and category names are not.
export default {
  pageTitle: `Changelog | ${siteConfig.name}`,
  heading: `what's new in ${siteConfig.name}`,
  description: 'Every release, with a short video and a full walkthrough from Thomas.',
  feedTitle: `${siteConfig.name} changelog`,
  crumb: '/ changelog',
  subscribe: 'Subscribe',
  filter: 'Filter by category',
  empty: 'No releases yet.',
  draft: 'Draft',
  categories: 'Categories',
  shippedIn: 'Shipped in {prs}',

  videoFormat: 'Video format',
  videoLong: 'Long-form · YouTube',
  videoShort: 'Short-form · 9:16',

  whatsNew: "What's new",
  unread: 'Unread',
  latest: `Latest releases in ${siteConfig.name}`,
  seeAll: 'See full changelog',
} as const
