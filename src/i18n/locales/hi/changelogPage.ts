import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `चेंजलॉग | ${siteConfig.name}`,
  heading: `${siteConfig.name} में नया क्या है`,
  description: 'हर रिलीज़, एक छोटे वीडियो और Thomas के पूरे वॉकथ्रू के साथ।',
  feedTitle: `${siteConfig.name} चेंजलॉग`,
  crumb: '/ चेंजलॉग',
  subscribe: 'सब्सक्राइब करें',
  filter: 'कैटेगरी से फ़िल्टर करें',
  empty: 'अभी कोई रिलीज़ नहीं है।',
  draft: 'ड्राफ़्ट',
  categories: 'कैटेगरी',
  shippedIn: '{prs} में रिलीज़ हुआ',
  videoFormat: 'वीडियो फ़ॉर्मैट',
  videoLong: 'लंबा वीडियो · YouTube',
  videoShort: 'छोटा वीडियो · 9:16',
  whatsNew: 'नया क्या है',
  unread: 'नहीं पढ़ा',
  latest: `${siteConfig.name} की नई रिलीज़`,
  seeAll: 'पूरा चेंजलॉग देखें',
} as const satisfies Translation<typeof en>
