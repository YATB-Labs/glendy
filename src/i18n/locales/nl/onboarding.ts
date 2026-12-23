import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'Welkom',
  notYou: 'Ben jij dit niet? Log uit',
  stepOf: 'Stap {step} van {total}',
  saveFailed: 'Opslaan is niet gelukt. Probeer het opnieuw.',
  youTitle: `Welkom bij ${siteConfig.name}`,
  yourName: 'Je naam',
  useCaseQuestion: 'Voor wie maak je content?',
  useCaseCreator: 'Voor mezelf',
  useCaseCreatorHint: 'Ik ben de creator',
  useCaseManager: 'Voor creators of merken die ik beheer',
  useCaseManagerHint: 'Bureau of manager',
  referralQuestion: `Hoe heb je over ${siteConfig.name} gehoord?`,
  referralPlaceholder: 'Maak een keuze',
  referralSearch: 'Google of een andere zoekmachine',
  referralFriend: 'Een vriend(in) of collega',
  referralPodcast: 'Een podcast of nieuwsbrief',
  referralOther: 'Ergens anders',
  referralDetail: 'Waar? (optioneel)',
  brandTitle: 'Geef je merk een naam',
  brandManagerSubtitle: 'Vul de naam in van de eerste creator of het eerste merk dat je beheert.',
  brandSubtitle: `Hier maakt ${siteConfig.name} content voor.`,
  brandName: 'Merknaam',
  brandMoreLater: 'Je kunt later meer merken toevoegen.',
  brandTaken: 'Je hebt al een merk met de naam {name}.',
  connectTitle: 'Verbind de accounts van {brand}',
  connectSoon: 'Accounts verbinden kan binnenkort.',
  connectSkip: 'Nu overslaan',
} as const satisfies Translation<typeof en>
