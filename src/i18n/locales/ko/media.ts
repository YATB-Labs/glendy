import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: '재생',
  pause: '일시정지',
  mute: '음소거',
  unmute: '음소거 해제',
  volume: '음량',
  seek: '재생 위치',
  position: '{total} 중 {time}',
  speed: '속도 {rate}×',
  wideView: '넓게 보기',
  compactView: '작게 보기',
  fullScreen: '전체 화면',
  exitFullScreen: '전체 화면 종료',
  cantPlay: '이 브라우저에서는 이 영상 형식을 재생할 수 없어요. 다운로드해서 보세요.',

  open: '{name} 열기',
  previousFile: '이전 파일',
  nextFile: '다음 파일',
  filePosition: '파일 {total}개 중 {number}번째',
  noPreview: '이 파일은 여기에서 볼 수 없어요. 다운로드해서 여세요.',
  download: '다운로드',
} as const satisfies Translation<typeof en>
