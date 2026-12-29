import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'تشغيل',
  pause: 'إيقاف مؤقت',
  mute: 'كتم الصوت',
  unmute: 'إلغاء كتم الصوت',
  volume: 'مستوى الصوت',
  seek: 'موضع التشغيل',
  position: '{time} من {total}',
  speed: 'السرعة \u2066{rate}×\u2069',
  wideView: 'عرض واسع',
  compactView: 'عرض مصغّر',
  fullScreen: 'ملء الشاشة',
  exitFullScreen: 'إنهاء ملء الشاشة',
  cantPlay: 'لا يمكن لهذا المتصفح تشغيل صيغة هذا الفيديو. نزّله لمشاهدته.',

  open: 'فتح {name}',
  previousFile: 'الملف السابق',
  nextFile: 'الملف التالي',
  filePosition: 'الملف {number} من {total}',
  noPreview: 'لا يمكن عرض هذا الملف هنا. نزّله لفتحه.',
  download: 'تنزيل',
} as const satisfies Translation<typeof en>
