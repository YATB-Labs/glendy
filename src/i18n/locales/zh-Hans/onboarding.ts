import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: '欢迎',
  notYou: '不是你？退出登录',
  stepOf: '第 {step} 步，共 {total} 步',
  saveFailed: '无法保存。请重试。',
  youTitle: `欢迎使用 ${siteConfig.name}`,
  yourName: '你的姓名',
  useCaseQuestion: '你在为谁制作内容？',
  useCaseCreator: '我自己',
  useCaseCreatorHint: '我是创作者',
  useCaseManager: '我管理的创作者或品牌',
  useCaseManagerHint: '机构或经纪人',
  referralQuestion: `你是从哪里了解到 ${siteConfig.name} 的？`,
  referralPlaceholder: '请选择',
  referralSearch: 'Google 或其他搜索引擎',
  referralFriend: '朋友或同事',
  referralPodcast: '播客或邮件通讯',
  referralOther: '其他渠道',
  referralDetail: '具体是哪里？（可选）',
  brandTitle: '为你的品牌命名',
  brandManagerSubtitle: '填写你管理的第一位创作者或第一个品牌的名称。',
  brandSubtitle: `${siteConfig.name} 将为它制作内容。`,
  brandName: '品牌名称',
  brandMoreLater: '以后可以添加更多品牌。',
  brandTaken: '你已有名为 {name} 的品牌。',
  connectTitle: '连接 {brand} 的账号',
  connectSoon: '账号连接功能即将推出。',
  connectSkip: '暂时跳过',
} as const satisfies Translation<typeof en>
