import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `ਨਵੇਂ ਬਦਲਾਅ | ${siteConfig.name}`,
  heading: `${siteConfig.name} ਵਿੱਚ ਨਵਾਂ ਕੀ ਹੈ`,
  description: 'ਹਰ ਰਿਲੀਜ਼, ਇੱਕ ਛੋਟੇ ਵੀਡੀਓ ਅਤੇ Thomas ਵੱਲੋਂ ਪੂਰੀ ਜਾਣਕਾਰੀ ਸਮੇਤ।',
  feedTitle: `${siteConfig.name} ਦੇ ਨਵੇਂ ਬਦਲਾਅ`,
  crumb: '/ ਨਵੇਂ ਬਦਲਾਅ',
  subscribe: 'ਸਬਸਕ੍ਰਾਈਬ ਕਰੋ',
  filter: 'ਸ਼੍ਰੇਣੀ ਮੁਤਾਬਕ ਫਿਲਟਰ ਕਰੋ',
  empty: 'ਹਾਲੇ ਕੋਈ ਰਿਲੀਜ਼ ਨਹੀਂ।',
  draft: 'ਡਰਾਫਟ',
  categories: 'ਸ਼੍ਰੇਣੀਆਂ',
  shippedIn: '{prs} ਵਿੱਚ ਜਾਰੀ ਹੋਇਆ',
  videoFormat: 'ਵੀਡੀਓ ਫਾਰਮੈਟ',
  videoLong: 'ਲੰਬਾ ਵੀਡੀਓ · YouTube',
  videoShort: 'ਛੋਟਾ ਵੀਡੀਓ · 9:16',
  whatsNew: 'ਨਵਾਂ ਕੀ ਹੈ',
  unread: 'ਨਹੀਂ ਪੜ੍ਹਿਆ',
  latest: `${siteConfig.name} ਦੀਆਂ ਨਵੀਆਂ ਰਿਲੀਜ਼ਾਂ`,
  seeAll: 'ਸਾਰੇ ਬਦਲਾਅ ਦੇਖੋ',
} as const satisfies Translation<typeof en>
