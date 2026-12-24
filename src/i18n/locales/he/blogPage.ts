import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'בלוג',
  pageTitle: `בלוג | ${siteConfig.name}`,
  description: `מדריכים ליוצרי תוכן על הפיכת סרטונים לקרוסלות ועל צמיחה ב-Instagram וב-TikTok, מבית ${siteConfig.name}.`,
  siteName: `הבלוג של ${siteConfig.name}`,
  category: 'קטגוריה',
  search: 'חיפוש בפוסטים',
  searchPlaceholder: 'חיפוש',
  empty: 'אין עדיין פוסטים',
  noMatches: 'אין פוסטים שמתאימים לחיפוש. נקו את הסינון כדי לראות את כל הפוסטים.',
  minRead: 'זמן קריאה: {minutes} דק׳',
  ctaHeadline: 'לפרסם יותר. לצמוח מהר יותר. לעבוד פחות.',
  breadcrumb: 'נתיב ניווט',
  breadcrumbBlog: 'בלוג',
  contents: 'תוכן העניינים',
  onThisPage: 'בדף הזה',
  published: 'פורסם ב-{date}',
  updated: 'עודכן ב-{date}',
  tldr: 'בקצרה',
  faq: 'שאלות נפוצות',
  related: 'פוסטים קשורים',
  ratio: 'יחס רוחב-גובה',
  ratioLandscape: 'לרוחב',
  ratioSquare: 'ריבוע',
  ratioPortrait: 'לאורך',
  ratioTallest: 'הכי גבוה',
} as const satisfies Translation<typeof en>
