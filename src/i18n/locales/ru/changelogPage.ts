import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `Список изменений | ${siteConfig.name}`,
  heading: `что нового в ${siteConfig.name}`,
  description: 'Каждый релиз с коротким видео и подробным разбором от Томаса.',
  feedTitle: `Список изменений ${siteConfig.name}`,
  crumb: '/ изменения',
  subscribe: 'Подписаться',
  filter: 'Фильтр по категории',
  empty: 'Релизов пока нет.',
  draft: 'Черновик',
  categories: 'Категории',
  shippedIn: 'Вошло в {prs}',
  videoFormat: 'Формат видео',
  videoLong: 'Полное видео · YouTube',
  videoShort: 'Короткое видео · 9:16',
  whatsNew: 'Что нового',
  unread: 'Не прочитано',
  latest: `Последние релизы ${siteConfig.name}`,
  seeAll: 'Все изменения',
} as const satisfies Translation<typeof en>
