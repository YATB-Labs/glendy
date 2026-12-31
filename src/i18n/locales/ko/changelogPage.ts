import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `업데이트 소식 | ${siteConfig.name}`,
  heading: `${siteConfig.name}의 새로운 소식`,
  description: '모든 업데이트를 짧은 영상과 Thomas의 자세한 설명으로 만나 보세요.',
  feedTitle: `${siteConfig.name} 업데이트 소식`,
  crumb: '/ 업데이트 소식',
  subscribe: '구독',
  filter: '카테고리로 필터링',
  empty: '아직 업데이트가 없어요.',
  draft: '초안',
  categories: '카테고리',
  shippedIn: '반영된 PR: {prs}',
  videoFormat: '영상 형식',
  videoLong: '긴 영상 · YouTube',
  videoShort: '짧은 영상 · 9:16',
  whatsNew: '새로운 소식',
  unread: '읽지 않음',
  latest: `${siteConfig.name}의 최신 업데이트`,
  seeAll: '전체 업데이트 보기',
} as const satisfies Translation<typeof en>
