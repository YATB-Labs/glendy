import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'Блог',
  pageTitle: `Блог | ${siteConfig.name}`,
  description: `Водичи за креаторе о претварању видео-снимака у каруселе и расту на Instagram-у и TikTok-у. Припрема их ${siteConfig.name}.`,
  siteName: `${siteConfig.name} блог`,
  category: 'Категорија',
  search: 'Претражи чланке',
  searchPlaceholder: 'Претрага',
  empty: 'Још нема чланака',
  noMatches: 'Ниједан чланак не одговара претрази. Обришите филтере да бисте видели све чланке.',
  minRead: '{minutes} мин читања',
  ctaHeadline: 'Више објава. Бржи раст. Мање посла.',
  breadcrumb: 'Путања',
  breadcrumbBlog: 'блог',
  contents: 'Садржај',
  onThisPage: 'На овој страници',
  published: 'Објављено {date}',
  updated: 'Ажурирано {date}',
  tldr: 'Укратко',
  faq: 'Честа питања',
  related: 'Слични чланци',
  ratio: 'Однос страница',
  ratioLandscape: 'Пејзаж',
  ratioSquare: 'Квадрат',
  ratioPortrait: 'Портрет',
  ratioTallest: 'Највиши формат',
} as const satisfies Translation<typeof en>
