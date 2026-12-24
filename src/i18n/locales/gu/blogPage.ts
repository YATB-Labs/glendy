import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'બ્લૉગ',
  pageTitle: `બ્લૉગ | ${siteConfig.name}`,
  description: `વીડિયોમાંથી કૅરોસેલ બનાવવા અને Instagram તથા TikTok પર આગળ વધવા વિશે ક્રિએટર્સ માટેની ગાઇડ, ${siteConfig.name} તરફથી.`,
  siteName: `${siteConfig.name} બ્લૉગ`,
  category: 'કૅટેગરી',
  search: 'પોસ્ટ શોધો',
  searchPlaceholder: 'શોધો',
  empty: 'હજી કોઈ પોસ્ટ નથી',
  noMatches: 'તમારી શોધ સાથે કોઈ પોસ્ટ મેળ ખાતી નથી. બધી પોસ્ટ જોવા માટે ફિલ્ટર દૂર કરો.',
  minRead: '{minutes} મિનિટનું વાંચન',
  ctaHeadline: 'વધુ પોસ્ટ. ઝડપી ગ્રોથ. ઓછી મહેનત.',
  breadcrumb: 'બ્રેડક્રમ્બ',
  breadcrumbBlog: 'બ્લૉગ',
  contents: 'વિષયસૂચિ',
  onThisPage: 'આ પેજ પર',
  published: 'પબ્લિશ: {date}',
  updated: 'અપડેટ: {date}',
  tldr: 'ટૂંકમાં',
  faq: 'સામાન્ય પ્રશ્નો',
  related: 'સંબંધિત પોસ્ટ',
  ratio: 'ઍસ્પેક્ટ રેશિયો',
  ratioLandscape: 'લેન્ડસ્કેપ',
  ratioSquare: 'ચોરસ',
  ratioPortrait: 'પોર્ટ્રેટ',
  ratioTallest: 'સૌથી લાંબું',
} as const satisfies Translation<typeof en>
