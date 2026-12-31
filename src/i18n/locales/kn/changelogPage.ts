import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `ಬದಲಾವಣೆಗಳ ಪಟ್ಟಿ | ${siteConfig.name}`,
  heading: `${siteConfig.name} ಯಲ್ಲಿ ಹೊಸದೇನಿದೆ`,
  description: 'ಪ್ರತಿ ಬಿಡುಗಡೆಯ ವಿವರ, ಜೊತೆಗೆ Thomas ಅವರ ಒಂದು ಚಿಕ್ಕ ವೀಡಿಯೊ ಮತ್ತು ಪೂರ್ಣ ವಿವರಣೆ.',
  feedTitle: `${siteConfig.name} ಬದಲಾವಣೆಗಳ ಪಟ್ಟಿ`,
  crumb: '/ ಬದಲಾವಣೆಗಳು',
  subscribe: 'ಚಂದಾದಾರರಾಗಿ',
  filter: 'ವರ್ಗದ ಪ್ರಕಾರ ಫಿಲ್ಟರ್ ಮಾಡಿ',
  empty: 'ಇನ್ನೂ ಬಿಡುಗಡೆಗಳಿಲ್ಲ.',
  draft: 'ಡ್ರಾಫ್ಟ್',
  categories: 'ವರ್ಗಗಳು',
  shippedIn: 'ಬಿಡುಗಡೆಯಾಗಿದ್ದು: {prs}',
  videoFormat: 'ವೀಡಿಯೊ ಸ್ವರೂಪ',
  videoLong: 'ದೀರ್ಘ ವೀಡಿಯೊ · YouTube',
  videoShort: 'ಕಿರು ವೀಡಿಯೊ · 9:16',
  whatsNew: 'ಹೊಸದೇನಿದೆ',
  unread: 'ಓದಿಲ್ಲ',
  latest: `${siteConfig.name} ಯ ಇತ್ತೀಚಿನ ಬಿಡುಗಡೆಗಳು`,
  seeAll: 'ಎಲ್ಲ ಬದಲಾವಣೆಗಳನ್ನು ನೋಡಿ',
} as const satisfies Translation<typeof en>
