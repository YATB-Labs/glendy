import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'ブログ',
  pageTitle: `ブログ | ${siteConfig.name}`,
  description: `動画をカルーセルに変えて、InstagramやTikTokで成長するためのクリエイター向けガイドを、${siteConfig.name}がお届けします。`,
  siteName: `${siteConfig.name}ブログ`,
  category: 'カテゴリー',
  search: '記事を検索',
  searchPlaceholder: '検索',
  empty: '記事はまだありません',
  noMatches: '検索に一致する記事はありません。すべての記事を見るには、絞り込みを解除してください。',
  minRead: '{minutes}分で読めます',
  ctaHeadline: 'もっと投稿。もっと速く成長。作業はもっと少なく。',
  breadcrumb: 'パンくずリスト',
  breadcrumbBlog: 'ブログ',
  contents: '目次',
  onThisPage: 'このページの内容',
  published: '公開日：{date}',
  updated: '更新日：{date}',
  tldr: '要約',
  faq: 'よくある質問',
  related: '関連記事',
  ratio: 'アスペクト比',
  ratioLandscape: '横長',
  ratioSquare: '正方形',
  ratioPortrait: '縦長',
  ratioTallest: '最も縦長',
} as const satisfies Translation<typeof en>
