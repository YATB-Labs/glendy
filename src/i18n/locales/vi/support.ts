import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'Cần hỗ trợ? Hãy gửi email đến <link>{email}</link>',
  founder: 'Thomas, nhà sáng lập, trực tiếp xử lý từng trường hợp.',
  bookCall: 'Đặt lịch gọi',
} as const satisfies Translation<typeof en>
