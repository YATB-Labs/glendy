import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'Reprodueix',
  pause: 'Posa en pausa',
  mute: 'Silencia',
  unmute: 'Activa el so',
  volume: 'Volum',
  seek: 'Barra de reproducció',
  position: '{time} de {total}',
  speed: 'Velocitat {rate}×',
  wideView: 'Vista àmplia',
  compactView: 'Vista compacta',
  fullScreen: 'Pantalla completa',
  exitFullScreen: 'Surt de la pantalla completa',
  cantPlay: 'Aquest navegador no pot reproduir el format d’aquest vídeo. Baixa’l per veure’l.',

  open: 'Obre {name}',
  previousFile: 'Fitxer anterior',
  nextFile: 'Fitxer següent',
  filePosition: 'Fitxer {number} de {total}',
  noPreview: 'Aquest fitxer no es pot mostrar aquí. Baixa’l per obrir-lo.',
  download: 'Baixa',
} as const satisfies Translation<typeof en>
