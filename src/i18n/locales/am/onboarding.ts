import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'እንኳን ደህና መጡ',
  notYou: 'እርስዎ አይደሉም? ይውጡ',
  stepOf: 'ደረጃ {step} ከ{total}',
  saveFailed: 'ማስቀመጥ አልተቻለም። እንደገና ይሞክሩ።',
  youTitle: `ወደ ${siteConfig.name} እንኳን ደህና መጡ`,
  yourName: 'የእርስዎ ስም',
  useCaseQuestion: 'ይዘት የሚሠሩት ለማን ነው?',
  useCaseCreator: 'ለራሴ',
  useCaseCreatorHint: 'የይዘት ፈጣሪው እኔ ነኝ',
  useCaseManager: 'ለማስተዳድራቸው የይዘት ፈጣሪዎች ወይም ብራንዶች',
  useCaseManagerHint: 'ኤጀንሲ ወይም ሥራ አስኪያጅ',
  referralQuestion: `ስለ ${siteConfig.name} እንዴት ሰሙ?`,
  referralPlaceholder: 'አንድ ይምረጡ',
  referralSearch: 'Google ወይም ሌላ የፍለጋ ሞተር',
  referralFriend: 'ጓደኛ ወይም የሥራ ባልደረባ',
  referralPodcast: 'ፖድካስት ወይም ጋዜጣዊ ኢሜይል',
  referralOther: 'ሌላ ቦታ',
  referralDetail: 'የት? (አማራጭ)',
  brandTitle: 'ለብራንድዎ ስም ይስጡ',
  brandManagerSubtitle: 'የሚያስተዳድሩትን የመጀመሪያ የይዘት ፈጣሪ ወይም ብራንድ ስም ይጻፉ።',
  brandSubtitle: `${siteConfig.name} ይዘት የሚሠራው ለዚህ ነው።`,
  brandName: 'የብራንድ ስም',
  brandMoreLater: 'በኋላ ተጨማሪ ብራንዶችን ማከል ይችላሉ።',
  brandTaken: '{name} የሚባል ብራንድ አስቀድሞ አለዎት።',
  connectTitle: 'የ{brand}ን መለያዎች ያገናኙ',
  connectSoon: 'መለያዎችን ማገናኘት በቅርቡ ይመጣል።',
  connectSkip: 'ለአሁን ዝለል',
} as const satisfies Translation<typeof en>
