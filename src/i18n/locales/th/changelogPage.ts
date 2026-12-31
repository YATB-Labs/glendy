import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `บันทึกการอัปเดต | ${siteConfig.name}`,
  heading: `มีอะไรใหม่ใน ${siteConfig.name}`,
  description: 'ทุกการอัปเดต พร้อมวิดีโอสั้นและวิดีโอแนะนำแบบเต็มจาก Thomas',
  feedTitle: `บันทึกการอัปเดตของ ${siteConfig.name}`,
  crumb: '/ บันทึกการอัปเดต',
  subscribe: 'ติดตาม',
  filter: 'กรองตามหมวดหมู่',
  empty: 'ยังไม่มีการอัปเดต',
  draft: 'ฉบับร่าง',
  categories: 'หมวดหมู่',
  shippedIn: 'ออกมาพร้อม {prs}',
  videoFormat: 'รูปแบบวิดีโอ',
  videoLong: 'วิดีโอยาว · YouTube',
  videoShort: 'วิดีโอสั้น · 9:16',
  whatsNew: 'มีอะไรใหม่',
  unread: 'ยังไม่ได้อ่าน',
  latest: `อัปเดตล่าสุดใน ${siteConfig.name}`,
  seeAll: 'ดูบันทึกการอัปเดตทั้งหมด',
} as const satisfies Translation<typeof en>
