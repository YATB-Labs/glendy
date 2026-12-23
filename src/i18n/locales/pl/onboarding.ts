import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'Witaj',
  notYou: 'To nie Ty? Wyloguj się',
  stepOf: 'Krok {step} z {total}',
  saveFailed: 'Nie udało się zapisać. Spróbuj ponownie.',
  youTitle: `Witaj w ${siteConfig.name}`,
  yourName: 'Twoje imię',
  useCaseQuestion: 'Dla kogo tworzysz treści?',
  useCaseCreator: 'Dla siebie',
  useCaseCreatorHint: 'Tworzę własne treści',
  useCaseManager: 'Dla twórców lub marek, którymi się zajmuję',
  useCaseManagerHint: 'Agencja lub menedżer',
  referralQuestion: `Skąd wiesz o ${siteConfig.name}?`,
  referralPlaceholder: 'Wybierz jedną',
  referralSearch: 'Z Google lub innej wyszukiwarki',
  referralFriend: 'Od znajomych lub z pracy',
  referralPodcast: 'Z podcastu lub newslettera',
  referralOther: 'Z innego miejsca',
  referralDetail: 'Skąd? (opcjonalnie)',
  brandTitle: 'Nazwij swoją markę',
  brandManagerSubtitle: 'Podaj nazwę pierwszego twórcy lub pierwszej marki, którymi się zajmujesz.',
  brandSubtitle: `Dla niej ${siteConfig.name} będzie tworzyć treści.`,
  brandName: 'Nazwa marki',
  brandMoreLater: 'Kolejne marki możesz dodać później.',
  brandTaken: 'Masz już markę o nazwie {name}.',
  connectTitle: 'Połącz konta marki {brand}',
  connectSoon: 'Łączenie kont będzie dostępne wkrótce.',
  connectSkip: 'Na razie pomiń',
} as const satisfies Translation<typeof en>
