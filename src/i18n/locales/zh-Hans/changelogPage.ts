import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `更新日志 | ${siteConfig.name}`,
  heading: `${siteConfig.name} 的新功能`,
  description: '每次更新都附有短视频，以及 Thomas 的完整讲解。',
  feedTitle: `${siteConfig.name} 更新日志`,
  crumb: '/ 更新日志',
  subscribe: '订阅',
  filter: '按分类筛选',
  empty: '暂无更新。',
  draft: '草稿',
  categories: '分类',
  shippedIn: '发布于 {prs}',
  videoFormat: '视频格式',
  videoLong: '长视频 · YouTube',
  videoShort: '短视频 · 9:16',
  whatsNew: '新功能',
  unread: '未读',
  latest: `${siteConfig.name} 的最新更新`,
  seeAll: '查看完整更新日志',
} as const satisfies Translation<typeof en>
