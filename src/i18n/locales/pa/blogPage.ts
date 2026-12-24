import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'ਬਲੌਗ',
  pageTitle: `ਬਲੌਗ | ${siteConfig.name}`,
  description: `${siteConfig.name} ਵੱਲੋਂ ਕ੍ਰੀਏਟਰਾਂ ਲਈ ਗਾਈਡਾਂ: ਵੀਡੀਓ ਨੂੰ ਕੈਰੋਸਲ ਵਿੱਚ ਬਦਲਣਾ ਅਤੇ Instagram ਤੇ TikTok ’ਤੇ ਅੱਗੇ ਵਧਣਾ।`,
  siteName: `${siteConfig.name} ਬਲੌਗ`,
  category: 'ਸ਼੍ਰੇਣੀ',
  search: 'ਪੋਸਟਾਂ ਖੋਜੋ',
  searchPlaceholder: 'ਖੋਜੋ',
  empty: 'ਹਾਲੇ ਕੋਈ ਪੋਸਟ ਨਹੀਂ',
  noMatches: 'ਤੁਹਾਡੀ ਖੋਜ ਨਾਲ ਕੋਈ ਪੋਸਟ ਨਹੀਂ ਮਿਲਦੀ। ਸਾਰੀਆਂ ਪੋਸਟਾਂ ਦੇਖਣ ਲਈ ਫਿਲਟਰ ਹਟਾਓ।',
  minRead: '{minutes} ਮਿੰਟ ਦੀ ਪੜ੍ਹਤ',
  ctaHeadline: 'ਵੱਧ ਪੋਸਟ ਕਰੋ। ਤੇਜ਼ੀ ਨਾਲ ਵਧੋ। ਘੱਟ ਮਿਹਨਤ ਕਰੋ।',
  breadcrumb: 'ਪੇਜ ਦਾ ਰਾਹ',
  breadcrumbBlog: 'ਬਲੌਗ',
  contents: 'ਵਿਸ਼ਾ-ਸੂਚੀ',
  onThisPage: 'ਇਸ ਪੇਜ ’ਤੇ',
  published: '{date} ਨੂੰ ਪ੍ਰਕਾਸ਼ਿਤ',
  updated: '{date} ਨੂੰ ਅੱਪਡੇਟ ਕੀਤਾ',
  tldr: 'ਸੰਖੇਪ ਵਿੱਚ',
  faq: 'ਆਮ ਸਵਾਲ',
  related: 'ਮਿਲਦੀਆਂ-ਜੁਲਦੀਆਂ ਪੋਸਟਾਂ',
  ratio: 'ਆਸਪੈਕਟ ਰੇਸ਼ੋ',
  ratioLandscape: 'ਲੈਂਡਸਕੇਪ',
  ratioSquare: 'ਵਰਗਾਕਾਰ',
  ratioPortrait: 'ਪੋਰਟ੍ਰੇਟ',
  ratioTallest: 'ਸਭ ਤੋਂ ਲੰਬਾ',
} as const satisfies Translation<typeof en>
