import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'Xush kelibsiz',
  notYou: 'Bu siz emasmisiz? Chiqish',
  stepOf: '{step}-qadam, jami {total} ta',
  saveFailed: 'Saqlab boʻlmadi. Qayta urinib koʻring.',
  youTitle: `${siteConfig.name} ilovasiga xush kelibsiz`,
  yourName: 'Ismingiz',
  useCaseQuestion: 'Kim uchun kontent yaratasiz?',
  useCaseCreator: 'Oʻzim uchun',
  useCaseCreatorHint: 'Muallif oʻzimman',
  useCaseManager: 'Men boshqaradigan mualliflar yoki brendlar uchun',
  useCaseManagerHint: 'Agentlik yoki menejer',
  referralQuestion: `${siteConfig.name} haqida qayerdan eshitdingiz?`,
  referralPlaceholder: 'Birini tanlang',
  referralSearch: 'Google yoki boshqa qidiruv tizimi',
  referralFriend: 'Doʻst yoki hamkasb',
  referralPodcast: 'Podkast yoki axborot byulleteni',
  referralOther: 'Boshqa joydan',
  referralDetail: 'Qayerdan? (ixtiyoriy)',
  brandTitle: 'Brendingizga nom bering',
  brandManagerSubtitle: 'Siz boshqaradigan birinchi muallif yoki brend nomini yozing.',
  brandSubtitle: `${siteConfig.name} kontentni shu brend uchun yaratadi.`,
  brandName: 'Brend nomi',
  brandMoreLater: 'Keyinroq yana brend qoʻshishingiz mumkin.',
  brandTaken: 'Sizda {name} nomli brend allaqachon bor.',
  connectTitle: '{brand} hisoblarini ulang',
  connectSoon: 'Hisoblarni ulash imkoniyati tez orada.',
  connectSkip: 'Hozircha oʻtkazish',
} as const satisfies Translation<typeof en>
