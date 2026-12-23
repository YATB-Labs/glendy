import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'നിറങ്ങൾ',
  noColors: 'ഇതുവരെ ബ്രാൻഡ് നിറങ്ങളില്ല.',
  colorList: 'ബ്രാൻഡ് നിറങ്ങൾ',
  removeColor: '{color} എന്ന നിറം നീക്കുക',
  pickColorTitle: 'നിറം തിരഞ്ഞെടുക്കുക',
  pickColor: 'ബ്രാൻഡ് നിറം തിരഞ്ഞെടുക്കുക',
  colorHex: 'ബ്രാൻഡ് നിറത്തിന്റെ ഹെക്സ് കോഡ്',
  addColor: 'നിറം ചേർക്കുക',
  errorHex: '#548cff പോലെയുള്ള 6 അക്ക ഹെക്സ് നിറം നൽകുക.',
  errorTooMany: '{max} ബ്രാൻഡ് നിറങ്ങൾ വരെ സേവ് ചെയ്യാം.',
  errorSave: 'നിങ്ങളുടെ ബ്രാൻഡ് കിറ്റ് സേവ് ചെയ്യാൻ കഴിഞ്ഞില്ല. വീണ്ടും ശ്രമിക്കുക.',
  fonts: 'ഫോണ്ടുകൾ',
  noFonts: 'ഇതുവരെ ബ്രാൻഡ് ഫോണ്ടുകളില്ല.',
  fontList: 'ബ്രാൻഡ് ഫോണ്ടുകൾ',
  removeFont: '{font} എന്ന ഫോണ്ട് നീക്കുക',
  chooseFonts: 'ബ്രാൻഡ് ഫോണ്ടുകൾ തിരഞ്ഞെടുക്കുക',
  pickFonts: 'ബ്രാൻഡ് ഫോണ്ടുകൾ തിരഞ്ഞെടുക്കുക',
} as const satisfies Translation<typeof en>
