import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'Oynat',
  pause: 'Duraklat',
  mute: 'Sesi kapat',
  unmute: 'Sesi aç',
  volume: 'Ses düzeyi',
  seek: 'Oynatma konumu',
  position: '{time} / {total}',
  speed: 'Hız {rate}×',
  wideView: 'Geniş görünüm',
  compactView: 'Kompakt görünüm',
  fullScreen: 'Tam ekran',
  exitFullScreen: 'Tam ekrandan çık',
  cantPlay: 'Bu tarayıcı videonun biçimini oynatamıyor. İzlemek için videoyu indir.',

  open: 'Aç: {name}',
  previousFile: 'Önceki dosya',
  nextFile: 'Sonraki dosya',
  filePosition: 'Dosya {number} / {total}',
  noPreview: 'Bu dosya burada gösterilemiyor. Açmak için indir.',
  download: 'İndir',
} as const satisfies Translation<typeof en>
