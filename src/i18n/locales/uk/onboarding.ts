import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'Вітаємо',
  notYou: 'Це не ви? Вийти',
  stepOf: 'Крок {step} із {total}',
  saveFailed: 'Не вдалося зберегти. Спробуйте ще раз.',
  youTitle: `Вітаємо в ${siteConfig.name}`,
  yourName: 'Ваше ім’я',
  useCaseQuestion: 'Для кого ви створюєте контент?',
  useCaseCreator: 'Для себе',
  useCaseCreatorHint: 'Я створюю власний контент',
  useCaseManager: 'Для авторів або брендів, якими я керую',
  useCaseManagerHint: 'Агенція або менеджмент',
  referralQuestion: `Звідки ви дізналися про ${siteConfig.name}?`,
  referralPlaceholder: 'Виберіть варіант',
  referralSearch: 'Google або інший пошуковик',
  referralFriend: 'Від друзів або колег',
  referralPodcast: 'З подкасту або розсилки',
  referralOther: 'З іншого джерела',
  referralDetail: 'Звідки саме? (необов’язково)',
  brandTitle: 'Назвіть свій бренд',
  brandManagerSubtitle: 'Вкажіть першого автора або бренд, яким ви керуєте.',
  brandSubtitle: `Для нього ${siteConfig.name} створюватиме контент.`,
  brandName: 'Назва бренду',
  brandMoreLater: 'Інші бренди можна додати пізніше.',
  brandTaken: 'У вас уже є бренд із назвою {name}.',
  connectTitle: 'Підключіть акаунти бренду {brand}',
  connectSoon: 'Підключення акаунтів скоро з’явиться.',
  connectSkip: 'Поки пропустити',
} as const satisfies Translation<typeof en>
