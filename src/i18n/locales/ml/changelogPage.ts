import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `മാറ്റങ്ങൾ | ${siteConfig.name}`,
  heading: `${siteConfig.name}-യിലെ പുതിയ കാര്യങ്ങൾ`,
  description: 'ഓരോ റിലീസും, ഒരു ചെറിയ വീഡിയോയും Thomas നൽകുന്ന പൂർണ്ണ വിവരണവും സഹിതം.',
  feedTitle: `${siteConfig.name} മാറ്റങ്ങൾ`,
  crumb: '/ മാറ്റങ്ങൾ',
  subscribe: 'സബ്‌സ്‌ക്രൈബ് ചെയ്യുക',
  filter: 'വിഭാഗം അനുസരിച്ച് ഫിൽട്ടർ ചെയ്യുക',
  empty: 'ഇതുവരെ റിലീസുകളില്ല.',
  draft: 'ഡ്രാഫ്റ്റ്',
  categories: 'വിഭാഗങ്ങൾ',
  shippedIn: 'റിലീസ് ചെയ്തത്: {prs}',
  videoFormat: 'വീഡിയോ ഫോർമാറ്റ്',
  videoLong: 'ദൈർഘ്യമേറിയത് · YouTube',
  videoShort: 'ഹ്രസ്വം · 9:16',
  whatsNew: 'പുതിയ കാര്യങ്ങൾ',
  unread: 'വായിക്കാത്തത്',
  latest: `${siteConfig.name}-യിലെ ഏറ്റവും പുതിയ റിലീസുകൾ`,
  seeAll: 'എല്ലാ മാറ്റങ്ങളും കാണുക',
} as const satisfies Translation<typeof en>
