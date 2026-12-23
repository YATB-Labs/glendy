import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'Velkommen',
  notYou: 'Ikke dig? Log ud',
  stepOf: 'Trin {step} af {total}',
  saveFailed: 'Det kunne ikke gemmes. Prøv igen.',
  youTitle: `Velkommen til ${siteConfig.name}`,
  yourName: 'Dit navn',
  useCaseQuestion: 'Hvem laver du indhold for?',
  useCaseCreator: 'Mig selv',
  useCaseCreatorHint: 'Jeg er creator',
  useCaseManager: 'Creators eller brands, jeg administrerer',
  useCaseManagerHint: 'Bureau eller manager',
  referralQuestion: `Hvor har du hørt om ${siteConfig.name}?`,
  referralPlaceholder: 'Vælg en mulighed',
  referralSearch: 'Google eller en anden søgemaskine',
  referralFriend: 'En ven eller kollega',
  referralPodcast: 'En podcast eller et nyhedsbrev',
  referralOther: 'Et andet sted',
  referralDetail: 'Hvor? (valgfrit)',
  brandTitle: 'Giv dit brand et navn',
  brandManagerSubtitle: 'Skriv navnet på den første creator eller det første brand, du administrerer.',
  brandSubtitle: `Det er det, ${siteConfig.name} laver indhold til.`,
  brandName: 'Brandnavn',
  brandMoreLater: 'Du kan tilføje flere brands senere.',
  brandTaken: 'Du har allerede et brand, der hedder {name}.',
  connectTitle: 'Forbind konti til {brand}',
  connectSoon: 'Du kan snart forbinde konti.',
  connectSkip: 'Spring over for nu',
} as const satisfies Translation<typeof en>
