import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'Welcome',
  notYou: 'Hindi ikaw ito? Mag-log out',
  stepOf: 'Hakbang {step} ng {total}',
  saveFailed: 'Hindi na-save. Subukan ulit.',
  youTitle: `Welcome sa ${siteConfig.name}`,
  yourName: 'Pangalan mo',
  useCaseQuestion: 'Para kanino ka gumagawa ng content?',
  useCaseCreator: 'Para sa sarili ko',
  useCaseCreatorHint: 'Ako ang creator',
  useCaseManager: 'Para sa mga creator o brand na pinamamahalaan ko',
  useCaseManagerHint: 'Agency o manager',
  referralQuestion: `Paano mo nalaman ang tungkol sa ${siteConfig.name}?`,
  referralPlaceholder: 'Pumili ng isa',
  referralSearch: 'Google o ibang search engine',
  referralFriend: 'Kaibigan o katrabaho',
  referralPodcast: 'Podcast o newsletter',
  referralOther: 'Iba pa',
  referralDetail: 'Saan? (opsyonal)',
  brandTitle: 'Pangalanan ang brand mo',
  brandManagerSubtitle: 'Ilagay ang pangalan ng unang creator o brand na pinamamahalaan mo.',
  brandSubtitle: `Para rito gumagawa ng content ang ${siteConfig.name}.`,
  brandName: 'Pangalan ng brand',
  brandMoreLater: 'Puwede kang magdagdag ng iba pang brand mamaya.',
  brandTaken: 'Mayroon ka nang brand na may pangalang {name}.',
  connectTitle: 'Ikonekta ang mga account ng {brand}',
  connectSoon: 'Malapit na ang pagkonekta ng mga account.',
  connectSkip: 'Laktawan muna',
} as const satisfies Translation<typeof en>
