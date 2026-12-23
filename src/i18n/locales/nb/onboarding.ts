import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'Velkommen',
  notYou: 'Ikke deg? Logg ut',
  stepOf: 'Trinn {step} av {total}',
  saveFailed: 'Kunne ikke lagre. Prøv igjen.',
  youTitle: `Velkommen til ${siteConfig.name}`,
  yourName: 'Navnet ditt',
  useCaseQuestion: 'Hvem lager du innhold for?',
  useCaseCreator: 'Meg selv',
  useCaseCreatorHint: 'Jeg lager innholdet',
  useCaseManager: 'Innholdsskapere eller merkevarer jeg jobber for',
  useCaseManagerHint: 'Byrå eller manager',
  referralQuestion: `Hvordan hørte du om ${siteConfig.name}?`,
  referralPlaceholder: 'Velg et alternativ',
  referralSearch: 'Google eller en annen søkemotor',
  referralFriend: 'En venn eller kollega',
  referralPodcast: 'En podkast eller et nyhetsbrev',
  referralOther: 'Et annet sted',
  referralDetail: 'Hvor? (valgfritt)',
  brandTitle: 'Gi merkevaren din et navn',
  brandManagerSubtitle: 'Skriv navnet på den første innholdsskaperen eller merkevaren du jobber for.',
  brandSubtitle: `Det er denne ${siteConfig.name} lager innhold for.`,
  brandName: 'Navn på merkevaren',
  brandMoreLater: 'Du kan legge til flere merkevarer senere.',
  brandTaken: 'Du har allerede en merkevare som heter {name}.',
  connectTitle: 'Koble til kontoene til {brand}',
  connectSoon: 'Snart kan du koble til kontoer.',
  connectSkip: 'Hopp over nå',
} as const satisfies Translation<typeof en>
