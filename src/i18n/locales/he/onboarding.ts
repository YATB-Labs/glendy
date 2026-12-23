import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'ברוכים הבאים',
  notYou: 'לא אתם? התנתקות',
  stepOf: 'שלב {step} מתוך {total}',
  saveFailed: 'השמירה נכשלה. נסו שוב.',
  youTitle: `ברוכים הבאים ל-${siteConfig.name}`,
  yourName: 'השם שלכם',
  useCaseQuestion: 'עבור מי אתם יוצרים תוכן?',
  useCaseCreator: 'עבור עצמי',
  useCaseCreatorHint: 'התוכן הוא שלי',
  useCaseManager: 'יוצרים או מותגים בניהולי',
  useCaseManagerHint: 'סוכנות או ניהול יוצרים',
  referralQuestion: `איך שמעתם על ${siteConfig.name}?`,
  referralPlaceholder: 'בחירה',
  referralSearch: 'Google או מנוע חיפוש אחר',
  referralFriend: 'מחברים או מהעבודה',
  referralPodcast: 'מפודקאסט או מניוזלטר',
  referralOther: 'ממקום אחר',
  referralDetail: 'מאיפה? (לא חובה)',
  brandTitle: 'תנו שם למותג',
  brandManagerSubtitle: 'כתבו את השם של היוצר או המותג הראשון שאתם מנהלים.',
  brandSubtitle: `עבורו ${siteConfig.name} ייצור תוכן.`,
  brandName: 'שם המותג',
  brandMoreLater: 'אפשר להוסיף עוד מותגים בהמשך.',
  brandTaken: 'כבר יש לכם מותג בשם {name}.',
  connectTitle: 'חיבור החשבונות של {brand}',
  connectSoon: 'חיבור חשבונות יהיה זמין בקרוב.',
  connectSkip: 'דילוג בינתיים',
} as const satisfies Translation<typeof en>
