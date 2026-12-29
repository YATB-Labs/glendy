import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'Пускане',
  pause: 'Пауза',
  mute: 'Изключване на звука',
  unmute: 'Включване на звука',
  volume: 'Сила на звука',
  seek: 'Превъртане',
  position: '{time} от {total}',
  speed: 'Скорост {rate}×',
  wideView: 'Широк изглед',
  compactView: 'Компактен изглед',
  fullScreen: 'Цял екран',
  exitFullScreen: 'Изход от цял екран',
  cantPlay: 'Този браузър не може да възпроизведе формата на видеото. Изтеглете го, за да го гледате.',

  open: 'Отваряне на {name}',
  previousFile: 'Предишен файл',
  nextFile: 'Следващ файл',
  filePosition: 'Файл {number} от {total}',
  noPreview: 'Този файл не може да се покаже тук. Изтеглете го, за да го отворите.',
  download: 'Изтегляне',
} as const satisfies Translation<typeof en>
