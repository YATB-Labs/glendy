import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: '博客',
  pageTitle: `博客 | ${siteConfig.name}`,
  description: `${siteConfig.name} 为创作者准备的指南：如何把视频变成轮播图，如何在 Instagram 和 TikTok 上涨粉。`,
  siteName: `${siteConfig.name} 博客`,
  category: '分类',
  search: '搜索文章',
  searchPlaceholder: '搜索',
  empty: '暂无文章',
  noMatches: '没有符合搜索条件的文章。清除筛选条件即可查看全部文章。',
  minRead: '阅读约 {minutes} 分钟',
  ctaHeadline: '发得更多，涨得更快，做得更轻松。',
  breadcrumb: '面包屑导航',
  breadcrumbBlog: '博客',
  contents: '目录',
  onThisPage: '本页内容',
  published: '发布于 {date}',
  updated: '更新于 {date}',
  tldr: '太长不看',
  faq: '常见问题',
  related: '相关文章',
  ratio: '宽高比',
  ratioLandscape: '横版',
  ratioSquare: '方形',
  ratioPortrait: '竖版',
  ratioTallest: '最长竖版',
} as const satisfies Translation<typeof en>
