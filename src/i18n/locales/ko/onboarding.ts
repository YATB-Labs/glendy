import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: '환영해요',
  notYou: '본인이 아닌가요? 로그아웃',
  stepOf: '{total}단계 중 {step}단계',
  saveFailed: '저장하지 못했어요. 다시 시도해 주세요.',
  youTitle: `${siteConfig.name}에 오신 것을 환영해요`,
  yourName: '이름',
  useCaseQuestion: '누구를 위한 콘텐츠를 만드나요?',
  useCaseCreator: '나',
  useCaseCreatorHint: '내가 크리에이터예요',
  useCaseManager: '내가 관리하는 크리에이터 또는 브랜드',
  useCaseManagerHint: '에이전시 또는 매니저',
  referralQuestion: `${siteConfig.name}를 어떻게 알게 됐나요?`,
  referralPlaceholder: '하나를 선택하세요',
  referralSearch: 'Google 또는 다른 검색 엔진',
  referralFriend: '친구 또는 동료',
  referralPodcast: '팟캐스트 또는 뉴스레터',
  referralOther: '그 외',
  referralDetail: '어디에서 알게 됐나요? (선택 사항)',
  brandTitle: '브랜드 이름을 정하세요',
  brandManagerSubtitle: '관리하는 첫 번째 크리에이터나 브랜드의 이름을 입력하세요.',
  brandSubtitle: `${siteConfig.name}가 이 브랜드의 콘텐츠를 만들어요.`,
  brandName: '브랜드 이름',
  brandMoreLater: '나중에 브랜드를 더 추가할 수 있어요.',
  brandTaken: '이미 {name} 브랜드가 있어요.',
  connectTitle: '{brand} 계정 연결',
  connectSoon: '계정 연결 기능은 곧 출시될 예정이에요.',
  connectSkip: '나중에 하기',
} as const satisfies Translation<typeof en>
