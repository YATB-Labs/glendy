import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: '部落格',
  pageTitle: `部落格 | ${siteConfig.name}`,
  description: `${siteConfig.name} 為創作者準備的指南：把影片變成輪播，並在 Instagram 和 TikTok 上持續成長。`,
  siteName: `${siteConfig.name} 部落格`,
  category: '分類',
  search: '搜尋文章',
  searchPlaceholder: '搜尋',
  empty: '目前還沒有文章',
  noMatches: '找不到符合搜尋條件的文章。清除篩選條件即可查看所有文章。',
  minRead: '閱讀時間 {minutes} 分鐘',
  ctaHeadline: '發得更多，成長更快，做得更少。',
  breadcrumb: '導覽路徑',
  breadcrumbBlog: '部落格',
  contents: '目錄',
  onThisPage: '本頁內容',
  published: '發佈於 {date}',
  updated: '更新於 {date}',
  tldr: '重點摘要',
  faq: '常見問題',
  related: '相關文章',
  ratio: '長寬比',
  ratioLandscape: '橫式',
  ratioSquare: '正方形',
  ratioPortrait: '直式',
  ratioTallest: '最長直式',
} as const satisfies Translation<typeof en>
