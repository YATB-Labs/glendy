import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'Blogu',
  pageTitle: `Blogu | ${siteConfig.name}`,
  description: `Miongozo kwa watayarishi kuhusu kugeuza video kuwa karuseli na kukuza akaunti kwenye Instagram na TikTok, kutoka ${siteConfig.name}.`,
  siteName: `Blogu ya ${siteConfig.name}`,
  category: 'Aina',
  search: 'Tafuta makala',
  searchPlaceholder: 'Tafuta',
  empty: 'Bado hakuna makala',
  noMatches: 'Hakuna makala yanayolingana na utafutaji wako. Futa vichujio ili uone makala yote.',
  minRead: 'Dakika {minutes} za kusoma',
  ctaHeadline: 'Chapisha zaidi. Kua haraka. Fanya kazi kidogo.',
  breadcrumb: 'Njia ya kurasa',
  breadcrumbBlog: 'blogu',
  contents: 'Yaliyomo',
  onThisPage: 'Kwenye ukurasa huu',
  published: 'Imechapishwa {date}',
  updated: 'Imesasishwa {date}',
  tldr: 'Kwa ufupi',
  faq: 'Maswali',
  related: 'Makala yanayohusiana',
  ratio: 'Uwiano wa upana na urefu',
  ratioLandscape: 'Mlalo',
  ratioSquare: 'Mraba',
  ratioPortrait: 'Wima',
  ratioTallest: 'Ndefu zaidi',
} as const satisfies Translation<typeof en>
