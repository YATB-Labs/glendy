import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `Nhật ký cập nhật | ${siteConfig.name}`,
  heading: `có gì mới trong ${siteConfig.name}`,
  description: 'Mọi bản phát hành, kèm một video ngắn và phần hướng dẫn đầy đủ từ Thomas.',
  feedTitle: `Nhật ký cập nhật của ${siteConfig.name}`,
  crumb: '/ nhật ký cập nhật',
  subscribe: 'Theo dõi',
  filter: 'Lọc theo danh mục',
  empty: 'Chưa có bản phát hành nào.',
  draft: 'Bản nháp',
  categories: 'Danh mục',
  shippedIn: 'Phát hành trong {prs}',
  videoFormat: 'Định dạng video',
  videoLong: 'Video dài · YouTube',
  videoShort: 'Video ngắn · 9:16',
  whatsNew: 'Có gì mới',
  unread: 'Chưa đọc',
  latest: `Các bản phát hành mới nhất của ${siteConfig.name}`,
  seeAll: 'Xem toàn bộ nhật ký cập nhật',
} as const satisfies Translation<typeof en>
