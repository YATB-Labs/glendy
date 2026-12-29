import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'Ijro etish',
  pause: 'Pauza',
  mute: 'Ovozni oʻchirish',
  unmute: 'Ovozni yoqish',
  volume: 'Ovoz balandligi',
  seek: 'Ijro pozitsiyasi',
  position: '{time}, jami {total}',
  speed: 'Tezlik: {rate}×',
  wideView: 'Keng koʻrinish',
  compactView: 'Ixcham koʻrinish',
  fullScreen: 'Toʻliq ekran',
  exitFullScreen: 'Toʻliq ekrandan chiqish',
  cantPlay: 'Bu brauzer video formatini ijro eta olmaydi. Koʻrish uchun uni yuklab oling.',

  open: 'Ochish: {name}',
  previousFile: 'Oldingi fayl',
  nextFile: 'Keyingi fayl',
  filePosition: '{number}-fayl, jami {total} ta',
  noPreview: 'Bu faylni shu yerda koʻrsatib boʻlmaydi. Ochish uchun uni yuklab oling.',
  download: 'Yuklab olish',
} as const satisfies Translation<typeof en>
