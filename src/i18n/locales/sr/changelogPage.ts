import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `Дневник промена | ${siteConfig.name}`,
  heading: `Шта је ново у апликацији ${siteConfig.name}`,
  description: 'Свако издање, уз кратак видео и детаљан приказ који води Thomas.',
  feedTitle: `${siteConfig.name} дневник промена`,
  crumb: '/ дневник промена',
  subscribe: 'Претплати се',
  filter: 'Филтрирај по категорији',
  empty: 'Још нема издања.',
  draft: 'Нацрт',
  categories: 'Категорије',
  shippedIn: 'Објављено у {prs}',
  videoFormat: 'Формат видеа',
  videoLong: 'Дуги формат · YouTube',
  videoShort: 'Кратки формат · 9:16',
  whatsNew: 'Шта је ново',
  unread: 'Непрочитано',
  latest: `Најновија издања апликације ${siteConfig.name}`,
  seeAll: 'Погледај цео дневник промена',
} as const satisfies Translation<typeof en>
