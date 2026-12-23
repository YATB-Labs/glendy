import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: '需要帮助？请发邮件至 <link>{email}</link>',
  founder: '创始人 Thomas 会亲自处理每一个问题。',
  bookCall: '预约通话',
} as const satisfies Translation<typeof en>
