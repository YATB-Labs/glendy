import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'ಪ್ಲೇ ಮಾಡಿ',
  pause: 'ವಿರಾಮಗೊಳಿಸಿ',
  mute: 'ಮ್ಯೂಟ್ ಮಾಡಿ',
  unmute: 'ಅನ್‌ಮ್ಯೂಟ್ ಮಾಡಿ',
  volume: 'ವಾಲ್ಯೂಮ್',
  seek: 'ವೀಡಿಯೊ ಟೈಮ್‌ಲೈನ್',
  position: '{total}ರಲ್ಲಿ {time}',
  speed: 'ವೇಗ {rate}×',
  wideView: 'ಅಗಲ ನೋಟ',
  compactView: 'ಕಿರು ನೋಟ',
  fullScreen: 'ಪೂರ್ಣ ಪರದೆ',
  exitFullScreen: 'ಪೂರ್ಣ ಪರದೆಯಿಂದ ಹೊರಬನ್ನಿ',
  cantPlay: 'ಈ ವೀಡಿಯೊದ ಸ್ವರೂಪವನ್ನು ಈ ಬ್ರೌಸರ್‌ನಲ್ಲಿ ಪ್ಲೇ ಮಾಡಲು ಆಗುವುದಿಲ್ಲ. ನೋಡಲು ಅದನ್ನು ಡೌನ್‌ಲೋಡ್ ಮಾಡಿ.',

  open: '{name} ತೆರೆಯಿರಿ',
  previousFile: 'ಹಿಂದಿನ ಫೈಲ್',
  nextFile: 'ಮುಂದಿನ ಫೈಲ್',
  filePosition: '{total}ರಲ್ಲಿ {number}ನೇ ಫೈಲ್',
  noPreview: 'ಈ ಫೈಲ್ ಅನ್ನು ಇಲ್ಲಿ ತೋರಿಸಲು ಆಗುವುದಿಲ್ಲ. ತೆರೆಯಲು ಅದನ್ನು ಡೌನ್‌ಲೋಡ್ ಮಾಡಿ.',
  download: 'ಡೌನ್‌ಲೋಡ್ ಮಾಡಿ',
} as const satisfies Translation<typeof en>
