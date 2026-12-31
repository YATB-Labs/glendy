import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `Ιστορικό αλλαγών | ${siteConfig.name}`,
  heading: `τι νέο υπάρχει στο ${siteConfig.name}`,
  description: 'Κάθε έκδοση, με ένα σύντομο βίντεο και πλήρη παρουσίαση από τον Thomas.',
  feedTitle: `Ιστορικό αλλαγών του ${siteConfig.name}`,
  crumb: '/ ιστορικό αλλαγών',
  subscribe: 'Εγγραφή',
  filter: 'Φιλτράρισμα ανά κατηγορία',
  empty: 'Δεν υπάρχουν ακόμη εκδόσεις.',
  draft: 'Πρόχειρο',
  categories: 'Κατηγορίες',
  shippedIn: 'Κυκλοφόρησε με: {prs}',
  videoFormat: 'Μορφή βίντεο',
  videoLong: 'Μεγάλο βίντεο · YouTube',
  videoShort: 'Σύντομο βίντεο · 9:16',
  whatsNew: 'Τι νέο υπάρχει',
  unread: 'Μη αναγνωσμένα',
  latest: `Τελευταίες εκδόσεις του ${siteConfig.name}`,
  seeAll: 'Όλο το ιστορικό αλλαγών',
} as const satisfies Translation<typeof en>
