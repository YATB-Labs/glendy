import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'Blog',
  pageTitle: `Blog | ${siteConfig.name}`,
  description: `Mga gabay para sa mga creator sa paggawa ng carousel mula sa video at sa pagpapalago sa Instagram at TikTok, mula sa ${siteConfig.name}.`,
  siteName: `Blog ng ${siteConfig.name}`,
  category: 'Kategorya',
  search: 'Maghanap ng post',
  searchPlaceholder: 'Maghanap',
  empty: 'Wala pang post',
  noMatches: 'Walang post na tumutugma sa hinahanap mo. I-clear ang mga filter para makita ang lahat ng post.',
  minRead: '{minutes} min na pagbabasa',
  ctaHeadline: 'Mag-post nang mas marami. Lumago nang mas mabilis. Magtrabaho nang mas kaunti.',
  breadcrumb: 'Breadcrumb',
  breadcrumbBlog: 'blog',
  contents: 'Talaan ng nilalaman',
  onThisPage: 'Sa page na ito',
  published: 'Na-publish noong {date}',
  updated: 'Na-update noong {date}',
  tldr: 'Buod',
  faq: 'FAQ',
  related: 'Mga kaugnay na post',
  ratio: 'Aspect ratio',
  ratioLandscape: 'Landscape',
  ratioSquare: 'Parisukat',
  ratioPortrait: 'Portrait',
  ratioTallest: 'Pinakamataas',
} as const satisfies Translation<typeof en>
