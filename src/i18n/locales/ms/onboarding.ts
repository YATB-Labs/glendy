import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'Selamat datang',
  notYou: 'Bukan anda? Log keluar',
  stepOf: 'Langkah {step} daripada {total}',
  saveFailed: 'Tidak dapat disimpan. Cuba lagi.',
  youTitle: `Selamat datang ke ${siteConfig.name}`,
  yourName: 'Nama anda',
  useCaseQuestion: 'Untuk siapakah anda menghasilkan kandungan?',
  useCaseCreator: 'Diri sendiri',
  useCaseCreatorHint: 'Saya pencipta kandungan',
  useCaseManager: 'Pencipta kandungan atau jenama yang saya urus',
  useCaseManagerHint: 'Agensi atau pengurus',
  referralQuestion: `Bagaimanakah anda mengetahui tentang ${siteConfig.name}?`,
  referralPlaceholder: 'Pilih satu',
  referralSearch: 'Google atau enjin carian lain',
  referralFriend: 'Rakan atau rakan sekerja',
  referralPodcast: 'Podcast atau surat berita',
  referralOther: 'Tempat lain',
  referralDetail: 'Di mana? (pilihan)',
  brandTitle: 'Namakan jenama anda',
  brandManagerSubtitle: 'Namakan pencipta kandungan atau jenama pertama yang anda urus.',
  brandSubtitle: `${siteConfig.name} akan menghasilkan kandungan untuk jenama ini.`,
  brandName: 'Nama jenama',
  brandMoreLater: 'Anda boleh menambah lebih banyak jenama kemudian.',
  brandTaken: 'Anda sudah mempunyai jenama bernama {name}.',
  connectTitle: 'Sambungkan akaun {brand}',
  connectSoon: 'Sambungan akaun akan datang tidak lama lagi.',
  connectSkip: 'Langkau buat masa ini',
} as const satisfies Translation<typeof en>
