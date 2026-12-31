import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `更新日誌 | ${siteConfig.name}`,
  heading: `${siteConfig.name} 最新動態`,
  description: '每次更新都附上短片，以及 Thomas 的完整導覽。',
  feedTitle: `${siteConfig.name} 更新日誌`,
  crumb: '/ 更新日誌',
  subscribe: '訂閱',
  filter: '依分類篩選',
  empty: '目前還沒有更新。',
  draft: '草稿',
  categories: '分類',
  shippedIn: '隨 {prs} 推出',
  videoFormat: '影片格式',
  videoLong: '長影片 · YouTube',
  videoShort: '短影片 · 9:16',
  whatsNew: '最新動態',
  unread: '未讀',
  latest: `${siteConfig.name} 最新更新`,
  seeAll: '查看完整更新日誌',
} as const satisfies Translation<typeof en>
