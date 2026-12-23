import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'Selamat datang',
  notYou: 'Bukan Anda? Keluar',
  stepOf: 'Langkah {step} dari {total}',
  saveFailed: 'Gagal menyimpan. Coba lagi.',
  youTitle: `Selamat datang di ${siteConfig.name}`,
  yourName: 'Nama Anda',
  useCaseQuestion: 'Untuk siapa Anda membuat konten?',
  useCaseCreator: 'Diri sendiri',
  useCaseCreatorHint: 'Saya kreatornya',
  useCaseManager: 'Kreator atau merek yang saya kelola',
  useCaseManagerHint: 'Agensi atau manajer',
  referralQuestion: `Dari mana Anda tahu tentang ${siteConfig.name}?`,
  referralPlaceholder: 'Pilih satu',
  referralSearch: 'Google atau mesin pencari lain',
  referralFriend: 'Teman atau rekan kerja',
  referralPodcast: 'Podcast atau newsletter',
  referralOther: 'Tempat lain',
  referralDetail: 'Di mana? (opsional)',
  brandTitle: 'Beri nama merek Anda',
  brandManagerSubtitle: 'Tulis nama kreator atau merek pertama yang Anda kelola.',
  brandSubtitle: `Untuk merek inilah ${siteConfig.name} membuat konten.`,
  brandName: 'Nama merek',
  brandMoreLater: 'Anda bisa menambah merek lain nanti.',
  brandTaken: 'Anda sudah punya merek bernama {name}.',
  connectTitle: 'Hubungkan akun {brand}',
  connectSoon: 'Fitur menghubungkan akun segera hadir.',
  connectSkip: 'Lewati dulu',
} as const satisfies Translation<typeof en>
