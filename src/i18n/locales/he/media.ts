import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'הפעלה',
  pause: 'השהיה',
  mute: 'השתקה',
  unmute: 'ביטול ההשתקה',
  volume: 'עוצמת קול',
  seek: 'מיקום בסרטון',
  position: '{time} מתוך {total}',
  speed: 'מהירות \u2066{rate}×\u2069',
  wideView: 'תצוגה רחבה',
  compactView: 'תצוגה מצומצמת',
  fullScreen: 'מסך מלא',
  exitFullScreen: 'יציאה ממסך מלא',
  cantPlay: 'הדפדפן הזה לא יכול להפעיל את הפורמט של הסרטון. הורידו אותו כדי לצפות.',

  open: 'פתיחת {name}',
  previousFile: 'הקובץ הקודם',
  nextFile: 'הקובץ הבא',
  filePosition: 'קובץ {number} מתוך {total}',
  noPreview: 'אי אפשר להציג את הקובץ הזה כאן. הורידו אותו כדי לפתוח.',
  download: 'הורדה',
} as const satisfies Translation<typeof en>
