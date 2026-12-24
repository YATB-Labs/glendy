import { siteConfig } from '#/lib/site'

// The frame around the blog. Posts are translated in content/blog/<slug>/, and category names are not.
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

  // The graphic in the Instagram carousel size post.
  ratio: 'Aspect ratio',
  ratioLandscape: 'Landscape',
  ratioSquare: 'Square',
  ratioPortrait: 'Portrait',
  ratioTallest: 'Tallest',
} as const
