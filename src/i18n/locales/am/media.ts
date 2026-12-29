import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'አጫውት',
  pause: 'ለአፍታ አቁም',
  mute: 'ድምፅ ዝጋ',
  unmute: 'ድምፅ ክፈት',
  volume: 'የድምፅ መጠን',
  seek: 'የማጫወቻ ቦታ',
  position: '{time} ከ{total}',
  speed: 'ፍጥነት {rate}×',
  wideView: 'ሰፊ እይታ',
  compactView: 'ጠባብ እይታ',
  fullScreen: 'ሙሉ ማያ ገጽ',
  exitFullScreen: 'ከሙሉ ማያ ገጽ ውጣ',
  cantPlay: 'ይህ አሳሽ የዚህን ቪዲዮ ቅርጸት ማጫወት አይችልም። ለመመልከት ያውርዱት።',

  open: '{name}ን ክፈት',
  previousFile: 'ቀዳሚ ፋይል',
  nextFile: 'ቀጣይ ፋይል',
  filePosition: 'ፋይል {number} ከ{total}',
  noPreview: 'ይህን ፋይል እዚህ ማሳየት አይቻልም። ለመክፈት ያውርዱት።',
  download: 'አውርድ',
} as const satisfies Translation<typeof en>
