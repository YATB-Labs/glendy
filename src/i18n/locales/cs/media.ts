import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'Přehrát',
  pause: 'Pozastavit',
  mute: 'Vypnout zvuk',
  unmute: 'Zapnout zvuk',
  volume: 'Hlasitost',
  seek: 'Posun ve videu',
  position: '{time} z {total}',
  speed: 'Rychlost {rate}×',
  wideView: 'Široké zobrazení',
  compactView: 'Kompaktní zobrazení',
  fullScreen: 'Celá obrazovka',
  exitFullScreen: 'Ukončit režim celé obrazovky',
  cantPlay: 'Tento prohlížeč nedokáže přehrát formát tohoto videa. Pokud se na něj chcete podívat, stáhněte si ho.',

  open: 'Otevřít {name}',
  previousFile: 'Předchozí soubor',
  nextFile: 'Další soubor',
  filePosition: 'Soubor {number} z {total}',
  noPreview: 'Tento soubor tu nejde zobrazit. Pokud ho chcete otevřít, stáhněte si ho.',
  download: 'Stáhnout',
} as const satisfies Translation<typeof en>
