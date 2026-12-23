import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'ಸಹಾಯ ಬೇಕೇ? <link>{email}</link> ಗೆ ಇಮೇಲ್ ಮಾಡಿ',
  founder: 'ಸಂಸ್ಥಾಪಕ Thomas ಪ್ರತಿಯೊಂದು ಪ್ರಕರಣವನ್ನೂ ಖುದ್ದಾಗಿ ನೋಡಿಕೊಳ್ಳುತ್ತಾರೆ.',
  bookCall: 'ಕರೆ ಬುಕ್ ಮಾಡಿ',
} as const satisfies Translation<typeof en>
