import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'ต้องการความช่วยเหลือไหม ส่งอีเมลมาที่ <link>{email}</link>',
  founder: 'Thomas ผู้ก่อตั้ง ดูแลทุกเคสด้วยตัวเอง',
  bookCall: 'จองเวลาโทรคุย',
} as const satisfies Translation<typeof en>
