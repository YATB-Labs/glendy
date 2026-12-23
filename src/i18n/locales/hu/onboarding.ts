import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'Üdvözlünk',
  notYou: 'Nem te vagy? Kijelentkezés',
  stepOf: '{step}/{total}. lépés',
  saveFailed: 'Nem sikerült menteni. Próbáld újra.',
  youTitle: `Üdvözöl a ${siteConfig.name}`,
  yourName: 'A neved',
  useCaseQuestion: 'Kinek készítesz tartalmat?',
  useCaseCreator: 'Magamnak',
  useCaseCreatorHint: 'Én vagyok a tartalomkészítő',
  useCaseManager: 'Az általam kezelt alkotóknak vagy márkáknak',
  useCaseManagerHint: 'Ügynökség vagy menedzser',
  referralQuestion: `Hol hallottál a ${siteConfig.name}ről?`,
  referralPlaceholder: 'Válassz egyet',
  referralSearch: 'Google vagy más kereső',
  referralFriend: 'Barát vagy munkatárs',
  referralPodcast: 'Podcast vagy hírlevél',
  referralOther: 'Máshol',
  referralDetail: 'Hol? (nem kötelező)',
  brandTitle: 'Nevezd el a márkádat',
  brandManagerSubtitle: 'Add meg az első általad kezelt alkotó vagy márka nevét.',
  brandSubtitle: `A ${siteConfig.name} ennek készít tartalmat.`,
  brandName: 'Márkanév',
  brandMoreLater: 'Később további márkákat is hozzáadhatsz.',
  brandTaken: 'Már van ilyen nevű márkád: {name}.',
  connectTitle: 'Csatlakoztasd a fiókokat ({brand})',
  connectSoon: 'A fiókok csatlakoztatása hamarosan elérhető.',
  connectSkip: 'Most kihagyom',
} as const satisfies Translation<typeof en>
