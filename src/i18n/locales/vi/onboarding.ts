import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'Chào mừng',
  notYou: 'Không phải bạn? Đăng xuất',
  stepOf: 'Bước {step} trên {total}',
  saveFailed: 'Không thể lưu. Hãy thử lại.',
  youTitle: `Chào mừng bạn đến với ${siteConfig.name}`,
  yourName: 'Tên của bạn',
  useCaseQuestion: 'Bạn làm nội dung cho ai?',
  useCaseCreator: 'Cho chính tôi',
  useCaseCreatorHint: 'Tôi là nhà sáng tạo nội dung',
  useCaseManager: 'Nhà sáng tạo hoặc thương hiệu tôi quản lý',
  useCaseManagerHint: 'Agency hoặc quản lý',
  referralQuestion: `Bạn biết đến ${siteConfig.name} từ đâu?`,
  referralPlaceholder: 'Chọn một mục',
  referralSearch: 'Google hoặc công cụ tìm kiếm khác',
  referralFriend: 'Bạn bè hoặc đồng nghiệp',
  referralPodcast: 'Podcast hoặc bản tin',
  referralOther: 'Nơi khác',
  referralDetail: 'Ở đâu? (không bắt buộc)',
  brandTitle: 'Đặt tên thương hiệu',
  brandManagerSubtitle: 'Nhập tên nhà sáng tạo hoặc thương hiệu đầu tiên bạn quản lý.',
  brandSubtitle: `${siteConfig.name} sẽ tạo nội dung cho thương hiệu này.`,
  brandName: 'Tên thương hiệu',
  brandMoreLater: 'Bạn có thể thêm thương hiệu khác sau.',
  brandTaken: 'Bạn đã có một thương hiệu tên là {name}.',
  connectTitle: 'Kết nối các tài khoản của {brand}',
  connectSoon: 'Tính năng kết nối tài khoản sắp có.',
  connectSkip: 'Bỏ qua lúc này',
} as const satisfies Translation<typeof en>
