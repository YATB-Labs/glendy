import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'Vitajte',
  notYou: 'Nie ste to vy? Odhláste sa',
  stepOf: 'Krok {step} z {total}',
  saveFailed: 'Uloženie sa nepodarilo. Skúste to znova.',
  youTitle: `Vitajte v ${siteConfig.name}`,
  yourName: 'Vaše meno',
  useCaseQuestion: 'Pre koho tvoríte obsah?',
  useCaseCreator: 'Pre seba',
  useCaseCreatorHint: 'Tvorím vlastný obsah',
  useCaseManager: 'Pre tvorcov alebo značky, ktoré spravujem',
  useCaseManagerHint: 'Agentúra alebo manažment',
  referralQuestion: `Ako ste sa dozvedeli o ${siteConfig.name}?`,
  referralPlaceholder: 'Vyberte možnosť',
  referralSearch: 'Google alebo iný vyhľadávač',
  referralFriend: 'Od známych alebo z práce',
  referralPodcast: 'Podcast alebo newsletter',
  referralOther: 'Odinakiaľ',
  referralDetail: 'Odkiaľ? (nepovinné)',
  brandTitle: 'Pomenujte svoju značku',
  brandManagerSubtitle: 'Zadajte názov prvého tvorcu alebo značky, ktorú spravujete.',
  brandSubtitle: `Pre ňu bude ${siteConfig.name} tvoriť obsah.`,
  brandName: 'Názov značky',
  brandMoreLater: 'Ďalšie značky môžete pridať neskôr.',
  brandTaken: 'Značku s názvom {name} už máte.',
  connectTitle: 'Pripojte účty značky {brand}',
  connectSoon: 'Pripájanie účtov bude dostupné už čoskoro.',
  connectSkip: 'Zatiaľ preskočiť',
} as const satisfies Translation<typeof en>
