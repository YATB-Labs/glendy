import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'ಸ್ವಾಗತ',
  notYou: 'ಇದು ನೀವಲ್ಲವೇ? ಲಾಗ್ ಔಟ್ ಮಾಡಿ',
  stepOf: '{total}ರಲ್ಲಿ {step}ನೇ ಹಂತ',
  saveFailed: 'ಉಳಿಸಲು ಸಾಧ್ಯವಾಗಲಿಲ್ಲ. ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
  youTitle: `${siteConfig.name} ಗೆ ಸ್ವಾಗತ`,
  yourName: 'ನಿಮ್ಮ ಹೆಸರು',
  useCaseQuestion: 'ನೀವು ಯಾರಿಗಾಗಿ ಕಂಟೆಂಟ್ ರಚಿಸುತ್ತಿದ್ದೀರಿ?',
  useCaseCreator: 'ನನಗಾಗಿ',
  useCaseCreatorHint: 'ನಾನೇ ಕ್ರಿಯೇಟರ್',
  useCaseManager: 'ನಾನು ನಿರ್ವಹಿಸುವ ಕ್ರಿಯೇಟರ್ ಅಥವಾ ಬ್ರ್ಯಾಂಡ್‌ಗಳಿಗಾಗಿ',
  useCaseManagerHint: 'ಏಜೆನ್ಸಿ ಅಥವಾ ಮ್ಯಾನೇಜರ್',
  referralQuestion: `${siteConfig.name} ಬಗ್ಗೆ ನಿಮಗೆ ಹೇಗೆ ತಿಳಿಯಿತು?`,
  referralPlaceholder: 'ಒಂದನ್ನು ಆರಿಸಿ',
  referralSearch: 'Google ಅಥವಾ ಬೇರೆ ಸರ್ಚ್ ಎಂಜಿನ್',
  referralFriend: 'ಸ್ನೇಹಿತರು ಅಥವಾ ಸಹೋದ್ಯೋಗಿ',
  referralPodcast: 'ಪಾಡ್‌ಕ್ಯಾಸ್ಟ್ ಅಥವಾ ನ್ಯೂಸ್‌ಲೆಟರ್',
  referralOther: 'ಬೇರೆ ಕಡೆಯಿಂದ',
  referralDetail: 'ಎಲ್ಲಿ? (ಐಚ್ಛಿಕ)',
  brandTitle: 'ನಿಮ್ಮ ಬ್ರ್ಯಾಂಡ್‌ಗೆ ಹೆಸರಿಡಿ',
  brandManagerSubtitle: 'ನೀವು ನಿರ್ವಹಿಸುವ ಮೊದಲ ಕ್ರಿಯೇಟರ್ ಅಥವಾ ಬ್ರ್ಯಾಂಡ್‌ನ ಹೆಸರು ನೀಡಿ.',
  brandSubtitle: `${siteConfig.name} ಕಂಟೆಂಟ್ ರಚಿಸುವುದು ಇದಕ್ಕಾಗಿ.`,
  brandName: 'ಬ್ರ್ಯಾಂಡ್ ಹೆಸರು',
  brandMoreLater: 'ನೀವು ನಂತರ ಇನ್ನಷ್ಟು ಬ್ರ್ಯಾಂಡ್‌ಗಳನ್ನು ಸೇರಿಸಬಹುದು.',
  brandTaken: '{name} ಹೆಸರಿನ ಬ್ರ್ಯಾಂಡ್ ಈಗಾಗಲೇ ನಿಮ್ಮ ಬಳಿ ಇದೆ.',
  connectTitle: '{brand} ಬ್ರ್ಯಾಂಡ್‌ನ ಖಾತೆಗಳನ್ನು ಕನೆಕ್ಟ್ ಮಾಡಿ',
  connectSoon: 'ಖಾತೆ ಕನೆಕ್ಟ್ ಮಾಡುವ ಸೌಲಭ್ಯ ಶೀಘ್ರದಲ್ಲೇ ಬರಲಿದೆ.',
  connectSkip: 'ಸದ್ಯಕ್ಕೆ ಬಿಟ್ಟುಬಿಡಿ',
} as const satisfies Translation<typeof en>
