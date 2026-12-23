import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: '歡迎',
  notYou: '不是你？登出',
  stepOf: '第 {step} 步，共 {total} 步',
  saveFailed: '無法儲存，請再試一次。',
  youTitle: `歡迎使用 ${siteConfig.name}`,
  yourName: '你的姓名',
  useCaseQuestion: '你為誰製作內容？',
  useCaseCreator: '我自己',
  useCaseCreatorHint: '我就是創作者',
  useCaseManager: '我管理的創作者或品牌',
  useCaseManagerHint: '代理商或經紀人',
  referralQuestion: `你是怎麼知道 ${siteConfig.name} 的？`,
  referralPlaceholder: '請選擇',
  referralSearch: 'Google 或其他搜尋引擎',
  referralFriend: '朋友或同事',
  referralPodcast: 'Podcast 或電子報',
  referralOther: '其他管道',
  referralDetail: '從哪裡得知？（選填）',
  brandTitle: '為你的品牌命名',
  brandManagerSubtitle: '輸入你管理的第一位創作者或第一個品牌的名稱。',
  brandSubtitle: `${siteConfig.name} 會為這個品牌製作內容。`,
  brandName: '品牌名稱',
  brandMoreLater: '之後可以再新增其他品牌。',
  brandTaken: '你已經有名為 {name} 的品牌。',
  connectTitle: '連結 {brand} 的帳號',
  connectSoon: '帳號連結功能即將推出。',
  connectSkip: '暫時略過',
} as const satisfies Translation<typeof en>
