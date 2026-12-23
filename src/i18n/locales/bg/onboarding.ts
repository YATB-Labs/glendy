import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'Добре дошли',
  notYou: 'Това не сте вие? Излезте',
  stepOf: 'Стъпка {step} от {total}',
  saveFailed: 'Не беше запазено. Опитайте отново.',
  youTitle: `Добре дошли в ${siteConfig.name}`,
  yourName: 'Вашето име',
  useCaseQuestion: 'За кого създавате съдържание?',
  useCaseCreator: 'За себе си',
  useCaseCreatorHint: 'Аз създавам съдържанието',
  useCaseManager: 'За създатели или брандове, които управлявам',
  useCaseManagerHint: 'Агенция или мениджър',
  referralQuestion: `Откъде научихте за ${siteConfig.name}?`,
  referralPlaceholder: 'Изберете',
  referralSearch: 'Google или друга търсачка',
  referralFriend: 'Приятел или колега',
  referralPodcast: 'Подкаст или бюлетин',
  referralOther: 'Другаде',
  referralDetail: 'Къде? (по желание)',
  brandTitle: 'Дайте име на бранда си',
  brandManagerSubtitle: 'Въведете името на първия създател или бранд, който управлявате.',
  brandSubtitle: `За него ${siteConfig.name} ще създава съдържание.`,
  brandName: 'Име на бранда',
  brandMoreLater: 'По-късно можете да добавите още брандове.',
  brandTaken: 'Вече имате бранд с име {name}.',
  connectTitle: 'Свържете акаунтите на {brand}',
  connectSoon: 'Свързването на акаунти идва скоро.',
  connectSkip: 'Пропускане засега',
} as const satisfies Translation<typeof en>
