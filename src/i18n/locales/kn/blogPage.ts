import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'ಬ್ಲಾಗ್',
  pageTitle: `ಬ್ಲಾಗ್ | ${siteConfig.name}`,
  description: `ವೀಡಿಯೊಗಳನ್ನು ಕ್ಯಾರೊಸೆಲ್‌ಗಳಾಗಿ ಪರಿವರ್ತಿಸಲು ಮತ್ತು Instagram, TikTok ನಲ್ಲಿ ಬೆಳೆಯಲು ಕ್ರಿಯೇಟರ್‌ಗಳಿಗೆ ${siteConfig.name} ನೀಡುವ ಮಾರ್ಗದರ್ಶಿಗಳು.`,
  siteName: `${siteConfig.name} ಬ್ಲಾಗ್`,
  category: 'ವರ್ಗ',
  search: 'ಪೋಸ್ಟ್‌ಗಳಲ್ಲಿ ಹುಡುಕಿ',
  searchPlaceholder: 'ಹುಡುಕಿ',
  empty: 'ಇನ್ನೂ ಪೋಸ್ಟ್‌ಗಳಿಲ್ಲ',
  noMatches: 'ನಿಮ್ಮ ಹುಡುಕಾಟಕ್ಕೆ ಹೊಂದುವ ಪೋಸ್ಟ್‌ಗಳಿಲ್ಲ. ಎಲ್ಲ ಪೋಸ್ಟ್‌ಗಳನ್ನು ನೋಡಲು ಫಿಲ್ಟರ್‌ಗಳನ್ನು ತೆರವುಗೊಳಿಸಿ.',
  minRead: '{minutes} ನಿಮಿಷದ ಓದು',
  ctaHeadline: 'ಹೆಚ್ಚು ಪೋಸ್ಟ್ ಮಾಡಿ. ವೇಗವಾಗಿ ಬೆಳೆಯಿರಿ. ಕಡಿಮೆ ಕೆಲಸ ಮಾಡಿ.',
  breadcrumb: 'ಪುಟದ ಹಾದಿ',
  breadcrumbBlog: 'ಬ್ಲಾಗ್',
  contents: 'ಪರಿವಿಡಿ',
  onThisPage: 'ಈ ಪುಟದಲ್ಲಿ',
  published: 'ಪ್ರಕಟಣೆ: {date}',
  updated: 'ಅಪ್‌ಡೇಟ್: {date}',
  tldr: 'ಸಾರಾಂಶ',
  faq: 'ಪ್ರಶ್ನೋತ್ತರ',
  related: 'ಸಂಬಂಧಿತ ಪೋಸ್ಟ್‌ಗಳು',
  ratio: 'ಆಕಾರ ಅನುಪಾತ',
  ratioLandscape: 'ಲ್ಯಾಂಡ್‌ಸ್ಕೇಪ್',
  ratioSquare: 'ಚೌಕ',
  ratioPortrait: 'ಪೋರ್ಟ್ರೇಟ್',
  ratioTallest: 'ಅತಿ ಎತ್ತರ',
} as const satisfies Translation<typeof en>
