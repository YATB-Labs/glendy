import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'Добро пожаловать',
  notYou: 'Это не вы? Выйти',
  stepOf: 'Шаг {step} из {total}',
  saveFailed: 'Не удалось сохранить. Попробуйте еще раз.',
  youTitle: `Добро пожаловать в ${siteConfig.name}`,
  yourName: 'Ваше имя',
  useCaseQuestion: 'Для кого вы создаете контент?',
  useCaseCreator: 'Для себя',
  useCaseCreatorHint: 'Я автор',
  useCaseManager: 'Для авторов или брендов, которых я веду',
  useCaseManagerHint: 'Агентство или менеджер',
  referralQuestion: `Как вы узнали о ${siteConfig.name}?`,
  referralPlaceholder: 'Выберите вариант',
  referralSearch: 'Google или другая поисковая система',
  referralFriend: 'Друзья или коллеги',
  referralPodcast: 'Подкаст или рассылка',
  referralOther: 'Другое',
  referralDetail: 'Где? (необязательно)',
  brandTitle: 'Назовите свой бренд',
  brandManagerSubtitle: 'Укажите первого автора или бренд, которого вы ведете.',
  brandSubtitle: `Для него ${siteConfig.name} будет создавать контент.`,
  brandName: 'Название бренда',
  brandMoreLater: 'Другие бренды можно добавить позже.',
  brandTaken: 'У вас уже есть бренд с названием {name}.',
  connectTitle: 'Подключите аккаунты бренда {brand}',
  connectSoon: 'Подключение аккаунтов скоро появится.',
  connectSkip: 'Пока пропустить',
} as const satisfies Translation<typeof en>
