import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `Список змін | ${siteConfig.name}`,
  heading: `що нового в ${siteConfig.name}`,
  description: 'Усі оновлення з коротким відео та докладним оглядом від Томаса.',
  feedTitle: `Список змін ${siteConfig.name}`,
  crumb: '/ список змін',
  subscribe: 'Підписатися',
  filter: 'Фільтр за категорією',
  empty: 'Оновлень поки немає.',
  draft: 'Чернетка',
  categories: 'Категорії',
  shippedIn: 'Випущено в {prs}',
  videoFormat: 'Формат відео',
  videoLong: 'Довге відео · YouTube',
  videoShort: 'Коротке відео · 9:16',
  whatsNew: 'Що нового',
  unread: 'Не прочитано',
  latest: `Останні оновлення ${siteConfig.name}`,
  seeAll: 'Увесь список змін',
} as const satisfies Translation<typeof en>
