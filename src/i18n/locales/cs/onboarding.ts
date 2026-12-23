import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'Vítejte',
  notYou: 'Nejste to vy? Odhlásit se',
  stepOf: 'Krok {step} z {total}',
  saveFailed: 'Uložení se nepovedlo. Zkuste to znovu.',
  youTitle: `Vítejte v ${siteConfig.name}`,
  yourName: 'Vaše jméno',
  useCaseQuestion: 'Pro koho tvoříte obsah?',
  useCaseCreator: 'Pro sebe',
  useCaseCreatorHint: 'Tvořím vlastní obsah',
  useCaseManager: 'Pro tvůrce nebo značky, které spravuji',
  useCaseManagerHint: 'Agentura nebo správa profilů',
  referralQuestion: `Odkud znáte ${siteConfig.name}?`,
  referralPlaceholder: 'Vyberte možnost',
  referralSearch: 'Google nebo jiný vyhledávač',
  referralFriend: 'Od známých nebo z práce',
  referralPodcast: 'Podcast nebo newsletter',
  referralOther: 'Odjinud',
  referralDetail: 'Odkud? (nepovinné)',
  brandTitle: 'Pojmenujte svou značku',
  brandManagerSubtitle: 'Zadejte jméno prvního tvůrce nebo značky, které spravujete.',
  brandSubtitle: `Pro ni bude ${siteConfig.name} tvořit obsah.`,
  brandName: 'Název značky',
  brandMoreLater: 'Další značky můžete přidat později.',
  brandTaken: 'Značku s názvem {name} už máte.',
  connectTitle: 'Připojte účty značky {brand}',
  connectSoon: 'Připojení účtů bude brzy k dispozici.',
  connectSkip: 'Zatím přeskočit',
} as const satisfies Translation<typeof en>
