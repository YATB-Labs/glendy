import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'Блог',
  pageTitle: `Блог | ${siteConfig.name}`,
  description: `Руководства для авторов о том, как превращать видео в карусели и расти в Instagram и TikTok, от ${siteConfig.name}.`,
  siteName: `Блог ${siteConfig.name}`,
  category: 'Категория',
  search: 'Поиск по статьям',
  searchPlaceholder: 'Поиск',
  empty: 'Статей пока нет',
  noMatches: 'По вашему запросу ничего не найдено. Сбросьте фильтры, чтобы увидеть все статьи.',
  minRead: '{minutes} мин чтения',
  ctaHeadline: 'Публикуйте больше. Растите быстрее. Работайте меньше.',
  breadcrumb: 'Навигационная цепочка',
  breadcrumbBlog: 'блог',
  contents: 'Содержание',
  onThisPage: 'На этой странице',
  published: 'Опубликовано {date}',
  updated: 'Обновлено {date}',
  tldr: 'Коротко',
  faq: 'Вопросы и ответы',
  related: 'Похожие статьи',
  ratio: 'Соотношение сторон',
  ratioLandscape: 'Горизонтальный',
  ratioSquare: 'Квадратный',
  ratioPortrait: 'Портретный',
  ratioTallest: 'Самый высокий',
} as const satisfies Translation<typeof en>
