import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'Karibu',
  notYou: 'Si wewe? Ondoka',
  stepOf: 'Hatua ya {step} kati ya {total}',
  saveFailed: 'Imeshindwa kuhifadhi. Jaribu tena.',
  youTitle: `Karibu ${siteConfig.name}`,
  yourName: 'Jina lako',
  useCaseQuestion: 'Unamtengenezea nani maudhui?',
  useCaseCreator: 'Mimi mwenyewe',
  useCaseCreatorHint: 'Mimi ndiye mtayarishi',
  useCaseManager: 'Watayarishi au chapa ninazosimamia',
  useCaseManagerHint: 'Wakala wa matangazo au meneja',
  referralQuestion: `Ulisikiaje kuhusu ${siteConfig.name}?`,
  referralPlaceholder: 'Chagua moja',
  referralSearch: 'Google au mtambo mwingine wa kutafuta',
  referralFriend: 'Rafiki au mfanyakazi mwenzangu',
  referralPodcast: 'Podikasti au jarida la barua pepe',
  referralOther: 'Mahali pengine',
  referralDetail: 'Wapi? (si lazima)',
  brandTitle: 'Ipe chapa yako jina',
  brandManagerSubtitle: 'Andika jina la mtayarishi au chapa ya kwanza unayosimamia.',
  brandSubtitle: `Hii ndiyo chapa ambayo ${siteConfig.name} huitengenezea maudhui.`,
  brandName: 'Jina la chapa',
  brandMoreLater: 'Unaweza kuongeza chapa zaidi baadaye.',
  brandTaken: 'Tayari una chapa inayoitwa {name}.',
  connectTitle: 'Unganisha akaunti za {brand}',
  connectSoon: 'Kuunganisha akaunti kunakuja hivi karibuni.',
  connectSkip: 'Ruka kwa sasa',
} as const satisfies Translation<typeof en>
