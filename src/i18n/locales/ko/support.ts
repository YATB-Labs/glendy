import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: '도움이 필요하신가요? <link>{email}</link> 주소로 이메일을 보내 주세요',
  founder: '창업자 Thomas가 모든 문의를 직접 처리해요.',
  bookCall: '통화 예약하기',
} as const satisfies Translation<typeof en>
