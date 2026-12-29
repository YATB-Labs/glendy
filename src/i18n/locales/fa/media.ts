import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'پخش',
  pause: 'مکث',
  mute: 'بی‌صدا کردن',
  unmute: 'وصل کردن صدا',
  volume: 'میزان صدا',
  seek: 'موقعیت پخش',
  position: '{time} از {total}',
  speed: 'سرعت \u2066{rate}×\u2069',
  wideView: 'نمای عریض',
  compactView: 'نمای فشرده',
  fullScreen: 'تمام‌صفحه',
  exitFullScreen: 'خروج از تمام‌صفحه',
  cantPlay: 'این مرورگر نمی‌تواند قالب این ویدیو را پخش کند. برای تماشا دانلودش کنید.',

  open: 'باز کردن {name}',
  previousFile: 'فایل قبلی',
  nextFile: 'فایل بعدی',
  filePosition: 'فایل {number} از {total}',
  noPreview: 'این فایل را نمی‌توان اینجا نمایش داد. برای باز کردن، دانلودش کنید.',
  download: 'دانلود',
} as const satisfies Translation<typeof en>
