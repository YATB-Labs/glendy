import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'Reproducir',
  pause: 'Pausar',
  mute: 'Silenciar',
  unmute: 'Activar sonido',
  volume: 'Volumen',
  seek: 'Barra de reproducción',
  position: '{time} de {total}',
  speed: 'Velocidad {rate}×',
  wideView: 'Vista amplia',
  compactView: 'Vista compacta',
  fullScreen: 'Pantalla completa',
  exitFullScreen: 'Salir de pantalla completa',
  cantPlay: 'Este navegador no puede reproducir el formato de este video. Descárgalo para verlo.',

  open: 'Abrir {name}',
  previousFile: 'Archivo anterior',
  nextFile: 'Archivo siguiente',
  filePosition: 'Archivo {number} de {total}',
  noPreview: 'Este archivo no se puede mostrar aquí. Descárgalo para abrirlo.',
  download: 'Descargar',
} as const satisfies Translation<typeof en>
