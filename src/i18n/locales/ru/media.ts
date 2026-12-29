import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'Воспроизвести',
  pause: 'Пауза',
  mute: 'Выключить звук',
  unmute: 'Включить звук',
  volume: 'Громкость',
  seek: 'Перемотка',
  position: '{time} из {total}',
  speed: 'Скорость {rate}×',
  wideView: 'Широкий вид',
  compactView: 'Компактный вид',
  fullScreen: 'На весь экран',
  exitFullScreen: 'Выйти из полноэкранного режима',
  cantPlay: 'Этот браузер не воспроизводит видео в таком формате. Скачайте его, чтобы посмотреть.',

  open: 'Открыть {name}',
  previousFile: 'Предыдущий файл',
  nextFile: 'Следующий файл',
  filePosition: 'Файл {number} из {total}',
  noPreview: 'Этот файл нельзя показать здесь. Скачайте его, чтобы открыть.',
  download: 'Скачать',
} as const satisfies Translation<typeof en>
