import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'چلائیں',
  pause: 'روکیں',
  mute: 'آواز بند کریں',
  unmute: 'آواز کھولیں',
  volume: 'آواز',
  seek: 'ویڈیو میں مقام',
  position: '{total} میں سے {time}',
  speed: 'رفتار \u2066{rate}×\u2069',
  wideView: 'چوڑا منظر',
  compactView: 'مختصر منظر',
  fullScreen: 'فل اسکرین',
  exitFullScreen: 'فل اسکرین سے نکلیں',
  cantPlay: 'یہ براؤزر اس ویڈیو کا فارمیٹ نہیں چلا سکتا۔ دیکھنے کے لیے اسے ڈاؤن لوڈ کریں۔',

  open: '{name} کھولیں',
  previousFile: 'پچھلی فائل',
  nextFile: 'اگلی فائل',
  filePosition: '{total} میں سے فائل {number}',
  noPreview: 'یہ فائل یہاں نہیں دکھائی جا سکتی۔ کھولنے کے لیے اسے ڈاؤن لوڈ کریں۔',
  download: 'ڈاؤن لوڈ کریں',
} as const satisfies Translation<typeof en>
