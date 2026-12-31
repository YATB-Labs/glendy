import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `יומן שינויים | ${siteConfig.name}`,
  heading: `מה חדש ב-${siteConfig.name}`,
  description: 'כל הגרסאות, עם סרטון קצר והדרכה מלאה מאת Thomas.',
  feedTitle: `יומן השינויים של ${siteConfig.name}`,
  crumb: '/ יומן שינויים',
  subscribe: 'הרשמה לעדכונים',
  filter: 'סינון לפי קטגוריה',
  empty: 'אין עדיין גרסאות.',
  draft: 'טיוטה',
  categories: 'קטגוריות',
  shippedIn: 'יצא ב-{prs}',
  videoFormat: 'פורמט הסרטון',
  videoLong: 'סרטון ארוך · YouTube',
  videoShort: 'סרטון קצר · 9:16',
  whatsNew: 'מה חדש',
  unread: 'לא נקרא',
  latest: `העדכונים האחרונים ב-${siteConfig.name}`,
  seeAll: 'ליומן השינויים המלא',
} as const satisfies Translation<typeof en>
