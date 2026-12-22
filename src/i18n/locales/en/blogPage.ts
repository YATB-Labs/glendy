import { siteConfig } from '#/lib/site'

// The frame around the blog. Posts and category names are not translated.
export default {
  navBlog: 'Blog',

  pageTitle: `Blog | ${siteConfig.name}`,
  description: `Guides for creators on turning videos into carousels and growing on Instagram and TikTok, from ${siteConfig.name}.`,
  siteName: `${siteConfig.name} blog`,
  category: 'Category',
  search: 'Search posts',
  searchPlaceholder: 'Search',
  empty: 'No posts yet',
  noMatches: 'No posts match your search. Clear the filters to see all posts.',

  minRead: '{minutes} min read',
  ctaHeadline: 'Post more. Grow faster. Work less.',

  breadcrumb: 'Breadcrumb',
  breadcrumbBlog: 'blog',
  contents: 'Table of contents',
  onThisPage: 'On this page',
  published: 'Published {date}',
  updated: 'Updated {date}',
  tldr: 'TL;DR',
  faq: 'FAQ',
  related: 'Related posts',
} as const
