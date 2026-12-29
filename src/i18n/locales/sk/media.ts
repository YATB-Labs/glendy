import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'Prehrať',
  pause: 'Pozastaviť',
  mute: 'Vypnúť zvuk',
  unmute: 'Zapnúť zvuk',
  volume: 'Hlasitosť',
  seek: 'Posun vo videu',
  position: '{time} z {total}',
  speed: 'Rýchlosť {rate}×',
  wideView: 'Široké zobrazenie',
  compactView: 'Kompaktné zobrazenie',
  fullScreen: 'Celá obrazovka',
  exitFullScreen: 'Ukončiť režim celej obrazovky',
  cantPlay: 'Tento prehliadač nedokáže prehrať formát tohto videa. Ak si ho chcete pozrieť, stiahnite si ho.',

  open: 'Otvoriť {name}',
  previousFile: 'Predchádzajúci súbor',
  nextFile: 'Ďalší súbor',
  filePosition: 'Súbor {number} z {total}',
  noPreview: 'Tento súbor sa tu nedá zobraziť. Ak ho chcete otvoriť, stiahnite si ho.',
  download: 'Stiahnuť',
} as const satisfies Translation<typeof en>
