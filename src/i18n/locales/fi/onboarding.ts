import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'Tervetuloa',
  notYou: 'Väärä tili? Kirjaudu ulos',
  stepOf: 'Vaihe {step} / {total}',
  saveFailed: 'Tallennus ei onnistunut. Yritä uudelleen.',
  youTitle: `Tervetuloa ${siteConfig.name}yn`,
  yourName: 'Nimesi',
  useCaseQuestion: 'Kenelle teet sisältöä?',
  useCaseCreator: 'Itselleni',
  useCaseCreatorHint: 'Olen itse sisällöntuottaja',
  useCaseManager: 'Edustamilleni tekijöille tai brändeille',
  useCaseManagerHint: 'Toimisto tai manageri',
  referralQuestion: `Mistä kuulit ${siteConfig.name}stä?`,
  referralPlaceholder: 'Valitse',
  referralSearch: 'Google tai muu hakukone',
  referralFriend: 'Ystävä tai työkaveri',
  referralPodcast: 'Podcast tai uutiskirje',
  referralOther: 'Jostain muualta',
  referralDetail: 'Mistä? (valinnainen)',
  brandTitle: 'Nimeä brändisi',
  brandManagerSubtitle: 'Anna ensimmäisen edustamasi sisällöntuottajan tai brändin nimi.',
  brandSubtitle: `Tälle ${siteConfig.name} tekee sisältöä.`,
  brandName: 'Brändin nimi',
  brandMoreLater: 'Voit lisätä brändejä myöhemmin.',
  brandTaken: 'Sinulla on jo brändi nimeltä {name}.',
  connectTitle: 'Yhdistä tilit brändille {brand}',
  connectSoon: 'Tilien yhdistäminen on tulossa pian.',
  connectSkip: 'Ohita toistaiseksi',
} as const satisfies Translation<typeof en>
