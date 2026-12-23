import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'ಬಣ್ಣಗಳು',
  noColors: 'ಇನ್ನೂ ಬ್ರ್ಯಾಂಡ್ ಬಣ್ಣಗಳಿಲ್ಲ.',
  colorList: 'ಬ್ರ್ಯಾಂಡ್ ಬಣ್ಣಗಳು',
  removeColor: '{color} ಬಣ್ಣ ತೆಗೆದುಹಾಕಿ',
  pickColorTitle: 'ಬಣ್ಣ ಆರಿಸಿ',
  pickColor: 'ಬ್ರ್ಯಾಂಡ್ ಬಣ್ಣ ಆರಿಸಿ',
  colorHex: 'ಬ್ರ್ಯಾಂಡ್ ಬಣ್ಣದ hex ಕೋಡ್',
  addColor: 'ಬಣ್ಣ ಸೇರಿಸಿ',
  errorHex: '#548cff ನಂತಹ 6 ಅಂಕಿಗಳ hex ಬಣ್ಣದ ಕೋಡ್ ನಮೂದಿಸಿ.',
  errorTooMany: 'ನೀವು ಗರಿಷ್ಠ {max} ಬ್ರ್ಯಾಂಡ್ ಬಣ್ಣಗಳನ್ನು ಉಳಿಸಬಹುದು.',
  errorSave: 'ನಿಮ್ಮ ಬ್ರ್ಯಾಂಡ್ ಕಿಟ್ ಉಳಿಸಲು ಸಾಧ್ಯವಾಗಲಿಲ್ಲ. ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
  fonts: 'ಫಾಂಟ್‌ಗಳು',
  noFonts: 'ಇನ್ನೂ ಬ್ರ್ಯಾಂಡ್ ಫಾಂಟ್‌ಗಳಿಲ್ಲ.',
  fontList: 'ಬ್ರ್ಯಾಂಡ್ ಫಾಂಟ್‌ಗಳು',
  removeFont: '{font} ಫಾಂಟ್ ತೆಗೆದುಹಾಕಿ',
  chooseFonts: 'ಬ್ರ್ಯಾಂಡ್ ಫಾಂಟ್‌ಗಳನ್ನು ಆರಿಸಿ',
  pickFonts: 'ಬ್ರ್ಯಾಂಡ್ ಫಾಂಟ್‌ಗಳನ್ನು ಆರಿಸಿ',
} as const satisfies Translation<typeof en>
