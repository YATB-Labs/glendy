import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'Ti diamo il benvenuto',
  notYou: 'Non sei tu? Esci',
  stepOf: 'Passaggio {step} di {total}',
  saveFailed: 'Impossibile salvare. Riprova.',
  youTitle: `Ti diamo il benvenuto su ${siteConfig.name}`,
  yourName: 'Il tuo nome',
  useCaseQuestion: 'Per chi crei contenuti?',
  useCaseCreator: 'Per me',
  useCaseCreatorHint: 'I contenuti sono miei',
  useCaseManager: 'Per i creator o i brand che gestisco',
  useCaseManagerHint: 'Agenzia o manager',
  referralQuestion: `Come hai conosciuto ${siteConfig.name}?`,
  referralPlaceholder: 'Scegli',
  referralSearch: 'Google o un altro motore di ricerca',
  referralFriend: 'Amici o colleghi',
  referralPodcast: 'Un podcast o una newsletter',
  referralOther: 'Altro',
  referralDetail: 'Dove? (facoltativo)',
  brandTitle: 'Dai un nome al tuo brand',
  brandManagerSubtitle: 'Inserisci il nome del primo creator o brand che gestisci.',
  brandSubtitle: `È il brand per cui ${siteConfig.name} crea contenuti.`,
  brandName: 'Nome del brand',
  brandMoreLater: 'Potrai aggiungere altri brand in seguito.',
  brandTaken: 'Hai già un brand che si chiama {name}.',
  connectTitle: 'Collega gli account di {brand}',
  connectSoon: 'Presto potrai collegare i tuoi account.',
  connectSkip: 'Salta per ora',
} as const satisfies Translation<typeof en>
