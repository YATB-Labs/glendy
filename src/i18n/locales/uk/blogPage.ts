import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'Блог',
  pageTitle: `Блог | ${siteConfig.name}`,
  description: `Поради для авторів від ${siteConfig.name}: як перетворювати відео на каруселі та розвивати акаунти в Instagram і TikTok.`,
  siteName: `Блог ${siteConfig.name}`,
  category: 'Категорія',
  search: 'Пошук статей',
  searchPlaceholder: 'Пошук',
  empty: 'Статей поки немає',
  noMatches: 'За вашим запитом статей не знайдено. Скиньте фільтри, щоб побачити всі статті.',
  minRead: '{minutes} хв читання',
  ctaHeadline: 'Більше дописів. Швидше зростання. Менше роботи.',
  breadcrumb: 'Навігаційний ланцюжок',
  breadcrumbBlog: 'блог',
  contents: 'Зміст',
  onThisPage: 'На цій сторінці',
  published: 'Опубліковано {date}',
  updated: 'Оновлено {date}',
  tldr: 'Коротко',
  faq: 'Поширені запитання',
  related: 'Схожі статті',
  ratio: 'Співвідношення сторін',
  ratioLandscape: 'Горизонтальний',
  ratioSquare: 'Квадрат',
  ratioPortrait: 'Портрет',
  ratioTallest: 'Найвищий',
} as const satisfies Translation<typeof en>
