import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'Lejátszás',
  pause: 'Szünet',
  mute: 'Némítás',
  unmute: 'Némítás feloldása',
  volume: 'Hangerő',
  seek: 'Lejátszási pozíció',
  position: '{time}, összesen {total}',
  speed: 'Sebesség: {rate}×',
  wideView: 'Széles nézet',
  compactView: 'Kompakt nézet',
  fullScreen: 'Teljes képernyő',
  exitFullScreen: 'Kilépés a teljes képernyőből',
  cantPlay: 'Ez a böngésző nem tudja lejátszani a videó formátumát. A megtekintéshez töltsd le.',

  open: 'Megnyitás: {name}',
  previousFile: 'Előző fájl',
  nextFile: 'Következő fájl',
  filePosition: '{number}. fájl, összesen {total}',
  noPreview: 'Ez a fájl itt nem jeleníthető meg. A megnyitásához töltsd le.',
  download: 'Letöltés',
} as const satisfies Translation<typeof en>
