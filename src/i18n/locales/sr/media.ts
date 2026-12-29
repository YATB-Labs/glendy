import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'Пусти',
  pause: 'Паузирај',
  mute: 'Искључи звук',
  unmute: 'Укључи звук',
  volume: 'Јачина звука',
  seek: 'Премотавање',
  position: '{time} од {total}',
  speed: 'Брзина {rate}×',
  wideView: 'Широки приказ',
  compactView: 'Компактни приказ',
  fullScreen: 'Цео екран',
  exitFullScreen: 'Изађи из целог екрана',
  cantPlay: 'Овај прегледач не може да пусти формат овог видеа. Преузмите га да бисте га погледали.',

  open: 'Отвори {name}',
  previousFile: 'Претходни фајл',
  nextFile: 'Следећи фајл',
  filePosition: 'Фајл {number} од {total}',
  noPreview: 'Овај фајл не може да се прикаже овде. Преузмите га да бисте га отворили.',
  download: 'Преузми',
} as const satisfies Translation<typeof en>
