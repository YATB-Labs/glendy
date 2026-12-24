import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: '블로그',
  pageTitle: `블로그 | ${siteConfig.name}`,
  description: `영상을 캐러셀로 바꾸고 Instagram과 TikTok에서 성장하는 방법을 담은 ${siteConfig.name}의 크리에이터 가이드예요.`,
  siteName: `${siteConfig.name} 블로그`,
  category: '카테고리',
  search: '글 검색',
  searchPlaceholder: '검색',
  empty: '아직 글이 없어요',
  noMatches: '검색 결과가 없어요. 필터를 지우면 모든 글을 볼 수 있어요.',
  minRead: '읽는 시간 {minutes}분',
  ctaHeadline: '더 많이 올리고, 더 빨리 성장하고, 일은 더 적게.',
  breadcrumb: '현재 위치',
  breadcrumbBlog: '블로그',
  contents: '목차',
  onThisPage: '이 페이지의 내용',
  published: '{date} 게시',
  updated: '{date} 업데이트',
  tldr: '요약',
  faq: '자주 묻는 질문',
  related: '관련 글',
  ratio: '화면 비율',
  ratioLandscape: '가로형',
  ratioSquare: '정사각형',
  ratioPortrait: '세로형',
  ratioTallest: '가장 긴 세로형',
} as const satisfies Translation<typeof en>
