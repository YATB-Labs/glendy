import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'Добро дошли',
  notYou: 'Нисте ви? Одјавите се',
  stepOf: 'Корак {step} од {total}',
  saveFailed: 'Чување није успело. Покушајте поново.',
  youTitle: `Добро дошли у ${siteConfig.name}`,
  yourName: 'Ваше име',
  useCaseQuestion: 'За кога правите садржај?',
  useCaseCreator: 'За себе',
  useCaseCreatorHint: 'Ја сам креатор',
  useCaseManager: 'За креаторе или брендове које водим',
  useCaseManagerHint: 'Агенција или менаџер',
  referralQuestion: `Како сте сазнали за ${siteConfig.name}?`,
  referralPlaceholder: 'Изаберите',
  referralSearch: 'Google или други претраживач',
  referralFriend: 'Пријатељ или колега',
  referralPodcast: 'Подкаст или билтен',
  referralOther: 'Негде другде',
  referralDetail: 'Где? (опционално)',
  brandTitle: 'Дајте назив свом бренду',
  brandManagerSubtitle: 'Унесите назив првог креатора или бренда који водите.',
  brandSubtitle: `За њега ${siteConfig.name} прави садржај.`,
  brandName: 'Назив бренда',
  brandMoreLater: 'Касније можете да додате још брендова.',
  brandTaken: 'Већ имате бренд под називом {name}.',
  connectTitle: 'Повежите налоге бренда {brand}',
  connectSoon: 'Повезивање налога стиже ускоро.',
  connectSkip: 'Прескочи за сада',
} as const satisfies Translation<typeof en>
