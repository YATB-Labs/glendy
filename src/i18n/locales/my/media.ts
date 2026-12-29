import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'ဖွင့်ရန်',
  pause: 'ခဏရပ်ရန်',
  mute: 'အသံပိတ်ရန်',
  unmute: 'အသံဖွင့်ရန်',
  volume: 'အသံအတိုးအကျယ်',
  seek: 'ဖွင့်မယ့်နေရာ',
  position: '{total} ထဲက {time}',
  speed: 'အမြန်နှုန်း {rate}×',
  wideView: 'မြင်ကွင်းကျယ်',
  compactView: 'မြင်ကွင်းကျဉ်း',
  fullScreen: 'မျက်နှာပြင်အပြည့်',
  exitFullScreen: 'မျက်နှာပြင်အပြည့်မှ ထွက်ရန်',
  cantPlay: 'ဒီဘရောက်ဇာက ဒီဗီဒီယိုပုံစံကို ဖွင့်လို့မရပါ။ ကြည့်ဖို့ ဒေါင်းလုဒ်လုပ်ပါ။',

  open: '{name} ကို ဖွင့်ရန်',
  previousFile: 'ယခင်ဖိုင်',
  nextFile: 'နောက်ဖိုင်',
  filePosition: 'ဖိုင် {total} ခုထဲက {number}',
  noPreview: 'ဒီဖိုင်ကို ဒီမှာ ပြလို့မရပါ။ ဖွင့်ဖို့ ဒေါင်းလုဒ်လုပ်ပါ။',
  download: 'ဒေါင်းလုဒ်လုပ်ရန်',
} as const satisfies Translation<typeof en>
