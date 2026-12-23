import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'ようこそ',
  notYou: '別の方ですか？ログアウト',
  stepOf: 'ステップ{step} / {total}',
  saveFailed: '保存できませんでした。もう一度お試しください。',
  youTitle: `${siteConfig.name}へようこそ`,
  yourName: 'お名前',
  useCaseQuestion: '誰のためにコンテンツを作りますか？',
  useCaseCreator: '自分',
  useCaseCreatorHint: '自分がクリエイター',
  useCaseManager: '担当しているクリエイターやブランド',
  useCaseManagerHint: '代理店またはマネージャー',
  referralQuestion: `${siteConfig.name}をどこで知りましたか？`,
  referralPlaceholder: '選択してください',
  referralSearch: 'Googleなどの検索エンジン',
  referralFriend: '友人や同僚',
  referralPodcast: 'ポッドキャストやニュースレター',
  referralOther: 'その他',
  referralDetail: 'どこで知りましたか？（任意）',
  brandTitle: 'ブランド名を決めましょう',
  brandManagerSubtitle: '最初に担当するクリエイターまたはブランドの名前を入力してください。',
  brandSubtitle: `${siteConfig.name}は、このブランドのためにコンテンツを作ります。`,
  brandName: 'ブランド名',
  brandMoreLater: 'ブランドは後から追加できます。',
  brandTaken: '{name}という名前のブランドはすでにあります。',
  connectTitle: '{brand}のアカウントを連携',
  connectSoon: 'アカウント連携は近日公開です。',
  connectSkip: '今はスキップ',
} as const satisfies Translation<typeof en>
