import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `Дневник на промените | ${siteConfig.name}`,
  heading: `какво ново в ${siteConfig.name}`,
  description: 'Всяка нова версия с кратко видео и подробно представяне от Thomas.',
  feedTitle: `Дневник на промените в ${siteConfig.name}`,
  crumb: '/ промени',
  subscribe: 'Абониране',
  filter: 'Филтриране по категория',
  empty: 'Все още няма нови версии.',
  draft: 'Чернова',
  categories: 'Категории',
  shippedIn: 'Включено в {prs}',
  videoFormat: 'Формат на видеото',
  videoLong: 'Дълго видео · YouTube',
  videoShort: 'Кратко видео · 9:16',
  whatsNew: 'Какво ново',
  unread: 'Непрочетено',
  latest: `Последни новости в ${siteConfig.name}`,
  seeAll: 'Всички промени',
} as const satisfies Translation<typeof en>
