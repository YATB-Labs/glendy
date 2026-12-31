import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `更新履歴 | ${siteConfig.name}`,
  heading: `${siteConfig.name}の最新情報`,
  description: 'すべてのリリースを、短い動画とThomasによる詳しい解説付きで紹介します。',
  feedTitle: `${siteConfig.name}の更新履歴`,
  crumb: '/ 更新履歴',
  subscribe: '購読する',
  filter: 'カテゴリーで絞り込む',
  empty: 'リリースはまだありません。',
  draft: '下書き',
  categories: 'カテゴリー',
  shippedIn: '{prs}でリリース',
  videoFormat: '動画の形式',
  videoLong: '長尺 · YouTube',
  videoShort: 'ショート · 9:16',
  whatsNew: '最新情報',
  unread: '未読',
  latest: `${siteConfig.name}の最新リリース`,
  seeAll: '更新履歴をすべて見る',
} as const satisfies Translation<typeof en>
