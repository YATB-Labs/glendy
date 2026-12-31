import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `चेंजलॉग | ${siteConfig.name}`,
  heading: `${siteConfig.name} मध्ये नवीन काय आहे`,
  description: 'प्रत्येक रिलीज, छोट्या व्हिडिओसह आणि Thomas कडून सविस्तर माहितीसह.',
  feedTitle: `${siteConfig.name} चेंजलॉग`,
  crumb: '/ चेंजलॉग',
  subscribe: 'सबस्क्राइब करा',
  filter: 'श्रेणीनुसार फिल्टर करा',
  empty: 'अजून कोणतेही रिलीज नाही.',
  draft: 'ड्राफ्ट',
  categories: 'श्रेणी',
  shippedIn: '{prs} मध्ये रिलीज केले',
  videoFormat: 'व्हिडिओ फॉरमॅट',
  videoLong: 'मोठा व्हिडिओ · YouTube',
  videoShort: 'छोटा व्हिडिओ · 9:16',
  whatsNew: 'नवीन काय आहे',
  unread: 'न वाचलेले',
  latest: `${siteConfig.name} मधील नवीनतम रिलीज`,
  seeAll: 'संपूर्ण चेंजलॉग पाहा',
} as const satisfies Translation<typeof en>
