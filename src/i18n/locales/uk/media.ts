import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'Відтворити',
  pause: 'Пауза',
  mute: 'Вимкнути звук',
  unmute: 'Увімкнути звук',
  volume: 'Гучність',
  seek: 'Перемотування',
  position: '{time} із {total}',
  speed: 'Швидкість {rate}×',
  wideView: 'Широкий вигляд',
  compactView: 'Компактний вигляд',
  fullScreen: 'На весь екран',
  exitFullScreen: 'Вийти з повноекранного режиму',
  cantPlay: 'Цей браузер не відтворює відео в такому форматі. Завантажте його, щоб переглянути.',

  open: 'Відкрити {name}',
  previousFile: 'Попередній файл',
  nextFile: 'Наступний файл',
  filePosition: 'Файл {number} із {total}',
  noPreview: 'Цей файл не можна показати тут. Завантажте його, щоб відкрити.',
  download: 'Завантажити',
} as const satisfies Translation<typeof en>
