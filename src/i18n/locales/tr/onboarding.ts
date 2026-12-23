import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'Hoş geldin',
  notYou: 'Sen değil misin? Çıkış yap',
  stepOf: 'Adım {step} / {total}',
  saveFailed: 'Kaydedilemedi. Tekrar dene.',
  youTitle: `${siteConfig.name}’ye hoş geldin`,
  yourName: 'Adın',
  useCaseQuestion: 'Kimin için içerik üretiyorsun?',
  useCaseCreator: 'Kendim için',
  useCaseCreatorHint: 'İçerik üreticisi benim',
  useCaseManager: 'Yönettiğim içerik üreticileri veya markalar için',
  useCaseManagerHint: 'Ajans veya menajer',
  referralQuestion: `${siteConfig.name}’yi nereden duydun?`,
  referralPlaceholder: 'Birini seç',
  referralSearch: 'Google veya başka bir arama motoru',
  referralFriend: 'Bir arkadaş veya iş arkadaşı',
  referralPodcast: 'Bir podcast veya bülten',
  referralOther: 'Başka bir yer',
  referralDetail: 'Nereden? (isteğe bağlı)',
  brandTitle: 'Markana ad ver',
  brandManagerSubtitle: 'Yönettiğin ilk içerik üreticisinin veya markanın adını yaz.',
  brandSubtitle: `${siteConfig.name} bu marka için içerik hazırlar.`,
  brandName: 'Marka adı',
  brandMoreLater: 'Daha sonra başka markalar ekleyebilirsin.',
  brandTaken: '{name} adında bir markan zaten var.',
  connectTitle: '{brand} hesaplarını bağla',
  connectSoon: 'Hesap bağlama yakında geliyor.',
  connectSkip: 'Şimdilik atla',
} as const satisfies Translation<typeof en>
