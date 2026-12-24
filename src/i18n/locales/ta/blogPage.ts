import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'வலைப்பதிவு',
  pageTitle: `வலைப்பதிவு | ${siteConfig.name}`,
  description: `வீடியோக்களைக் கேரோசல்களாக மாற்றுவது, Instagram மற்றும் TikTok-இல் வளர்வது குறித்து கிரியேட்டர்களுக்கு ${siteConfig.name} வழங்கும் வழிகாட்டிகள்.`,
  siteName: `${siteConfig.name} வலைப்பதிவு`,
  category: 'வகை',
  search: 'கட்டுரைகளில் தேடு',
  searchPlaceholder: 'தேடு',
  empty: 'இன்னும் கட்டுரைகள் இல்லை',
  noMatches: 'உங்கள் தேடலுக்குப் பொருந்தும் கட்டுரைகள் இல்லை. எல்லாக் கட்டுரைகளையும் பார்க்க, வடிப்பான்களை அழிக்கவும்.',
  minRead: '{minutes} நிமிட வாசிப்பு',
  ctaHeadline: 'அதிகம் பதிவிடுங்கள். வேகமாக வளருங்கள். குறைவாக உழையுங்கள்.',
  breadcrumb: 'பக்கப் பாதை',
  breadcrumbBlog: 'வலைப்பதிவு',
  contents: 'உள்ளடக்க அட்டவணை',
  onThisPage: 'இந்தப் பக்கத்தில்',
  published: 'வெளியிட்டது: {date}',
  updated: 'புதுப்பித்தது: {date}',
  tldr: 'சுருக்கமாக',
  faq: 'பொதுவான கேள்விகள்',
  related: 'தொடர்புடைய கட்டுரைகள்',
  ratio: 'தோற்ற விகிதம்',
  ratioLandscape: 'லேண்ட்ஸ்கேப்',
  ratioSquare: 'சதுரம்',
  ratioPortrait: 'போர்ட்ரெய்ட்',
  ratioTallest: 'மிக நெடியது',
} as const satisfies Translation<typeof en>
