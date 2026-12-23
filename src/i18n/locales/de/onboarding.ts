import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'Willkommen',
  notYou: 'Das bist nicht du? Abmelden',
  stepOf: 'Schritt {step} von {total}',
  saveFailed: 'Speichern fehlgeschlagen. Versuch es noch einmal.',
  youTitle: `Willkommen bei ${siteConfig.name}`,
  yourName: 'Dein Name',
  useCaseQuestion: 'Für wen erstellst du Content?',
  useCaseCreator: 'Für mich',
  useCaseCreatorHint: 'Ich bin selbst Creator',
  useCaseManager: 'Für Creator oder Marken, die ich betreue',
  useCaseManagerHint: 'Agentur oder Management',
  referralQuestion: `Wie hast du von ${siteConfig.name} erfahren?`,
  referralPlaceholder: 'Bitte auswählen',
  referralSearch: 'Google oder eine andere Suchmaschine',
  referralFriend: 'Aus dem Freundes- oder Kollegenkreis',
  referralPodcast: 'Ein Podcast oder Newsletter',
  referralOther: 'Woanders',
  referralDetail: 'Wo? (optional)',
  brandTitle: 'Gib deiner Marke einen Namen',
  brandManagerSubtitle: 'Nenne den ersten Creator oder die erste Marke, die du betreust.',
  brandSubtitle: `Dafür erstellt ${siteConfig.name} Content.`,
  brandName: 'Name der Marke',
  brandMoreLater: 'Weitere Marken kannst du später hinzufügen.',
  brandTaken: 'Du hast schon eine Marke mit dem Namen {name}.',
  connectTitle: 'Verbinde die Konten von {brand}',
  connectSoon: 'Kontoverbindungen kommen bald.',
  connectSkip: 'Erst einmal überspringen',
} as const satisfies Translation<typeof en>
