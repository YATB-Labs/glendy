import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'Blog',
  pageTitle: `Blog | ${siteConfig.name}`,
  description: `Hướng dẫn từ ${siteConfig.name} dành cho nhà sáng tạo nội dung: cách biến video thành carousel và phát triển trên Instagram, TikTok.`,
  siteName: `Blog của ${siteConfig.name}`,
  category: 'Danh mục',
  search: 'Tìm bài viết',
  searchPlaceholder: 'Tìm kiếm',
  empty: 'Chưa có bài viết nào',
  noMatches: 'Không có bài viết nào khớp với tìm kiếm của bạn. Hãy xóa bộ lọc để xem tất cả bài viết.',
  minRead: '{minutes} phút đọc',
  ctaHeadline: 'Đăng nhiều hơn. Phát triển nhanh hơn. Làm ít hơn.',
  breadcrumb: 'Đường dẫn điều hướng',
  breadcrumbBlog: 'blog',
  contents: 'Mục lục',
  onThisPage: 'Trên trang này',
  published: 'Đăng ngày {date}',
  updated: 'Cập nhật ngày {date}',
  tldr: 'Tóm tắt',
  faq: 'Hỏi đáp',
  related: 'Bài viết liên quan',
  ratio: 'Tỷ lệ khung hình',
  ratioLandscape: 'Ngang',
  ratioSquare: 'Vuông',
  ratioPortrait: 'Dọc',
  ratioTallest: 'Cao nhất',
} as const satisfies Translation<typeof en>
