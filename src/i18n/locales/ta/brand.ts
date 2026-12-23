import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'நிறங்கள்',
  noColors: 'இன்னும் பிராண்டு நிறங்கள் இல்லை.',
  colorList: 'பிராண்டு நிறங்கள்',
  removeColor: '{color} நிறத்தை அகற்று',
  pickColorTitle: 'நிறத்தைத் தேர்வுசெய்க',
  pickColor: 'பிராண்டு நிறத்தைத் தேர்வுசெய்',
  colorHex: 'பிராண்டு நிறத்தின் hex',
  addColor: 'நிறத்தைச் சேர்',
  errorHex: '#548cff போன்ற 6 இலக்க hex நிறக் குறியீட்டை உள்ளிடவும்.',
  errorTooMany: 'அதிகபட்சம் {max} பிராண்டு நிறங்களைச் சேமிக்கலாம்.',
  errorSave: 'உங்கள் பிராண்டு கிட்டைச் சேமிக்க முடியவில்லை. மீண்டும் முயலவும்.',
  fonts: 'எழுத்துருக்கள்',
  noFonts: 'இன்னும் பிராண்டு எழுத்துருக்கள் இல்லை.',
  fontList: 'பிராண்டு எழுத்துருக்கள்',
  removeFont: '{font} எழுத்துருவை அகற்று',
  chooseFonts: 'பிராண்டு எழுத்துருக்களைத் தேர்வுசெய்க',
  pickFonts: 'பிராண்டு எழுத்துருக்களைத் தேர்வுசெய்',
} as const satisfies Translation<typeof en>
