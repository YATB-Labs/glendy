import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'Блог',
  pageTitle: `Блог | ${siteConfig.name}`,
  description: `Ръководства от ${siteConfig.name} за създатели на съдържание: как да превръщате видеа в карусели и да растете в Instagram и TikTok.`,
  siteName: `Блогът на ${siteConfig.name}`,
  category: 'Категория',
  search: 'Търсене в статиите',
  searchPlaceholder: 'Търсене',
  empty: 'Все още няма статии',
  noMatches: 'Няма статии, които отговарят на търсенето. Изчистете филтрите, за да видите всички.',
  minRead: '{minutes} мин четене',
  ctaHeadline: 'Публикувайте повече. Растете по-бързо. Работете по-малко.',
  breadcrumb: 'Навигационна пътека',
  breadcrumbBlog: 'блог',
  contents: 'Съдържание',
  onThisPage: 'На тази страница',
  published: 'Публикувана на {date}',
  updated: 'Обновена на {date}',
  tldr: 'Накратко',
  faq: 'Често задавани въпроси',
  related: 'Свързани статии',
  ratio: 'Съотношение на страните',
  ratioLandscape: 'Пейзаж',
  ratioSquare: 'Квадрат',
  ratioPortrait: 'Портрет',
  ratioTallest: 'Най-висок',
} as const satisfies Translation<typeof en>
