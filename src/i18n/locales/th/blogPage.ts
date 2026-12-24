import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'บล็อก',
  pageTitle: `บล็อก | ${siteConfig.name}`,
  description: `คู่มือสำหรับครีเอเตอร์จาก ${siteConfig.name} ว่าด้วยการเปลี่ยนวิดีโอเป็นแครูเซลและการเติบโตบน Instagram และ TikTok`,
  siteName: `บล็อก ${siteConfig.name}`,
  category: 'หมวดหมู่',
  search: 'ค้นหาบทความ',
  searchPlaceholder: 'ค้นหา',
  empty: 'ยังไม่มีบทความ',
  noMatches: 'ไม่มีบทความที่ตรงกับการค้นหา ล้างตัวกรองเพื่อดูบทความทั้งหมด',
  minRead: 'อ่าน {minutes} นาที',
  ctaHeadline: 'โพสต์ได้มากขึ้น โตเร็วขึ้น ทำงานน้อยลง',
  breadcrumb: 'เส้นทางนำทาง',
  breadcrumbBlog: 'บล็อก',
  contents: 'สารบัญ',
  onThisPage: 'ในหน้านี้',
  published: 'เผยแพร่ {date}',
  updated: 'อัปเดต {date}',
  tldr: 'สรุปสั้นๆ',
  faq: 'คำถามที่พบบ่อย',
  related: 'บทความที่เกี่ยวข้อง',
  ratio: 'อัตราส่วนภาพ',
  ratioLandscape: 'แนวนอน',
  ratioSquare: 'จัตุรัส',
  ratioPortrait: 'แนวตั้ง',
  ratioTallest: 'สูงที่สุด',
} as const satisfies Translation<typeof en>
