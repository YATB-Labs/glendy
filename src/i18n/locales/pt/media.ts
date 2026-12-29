import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'Reproduzir',
  pause: 'Pausar',
  mute: 'Silenciar',
  unmute: 'Ativar som',
  volume: 'Volume',
  seek: 'Barra de reprodução',
  position: '{time} de {total}',
  speed: 'Velocidade {rate}×',
  wideView: 'Visualização ampla',
  compactView: 'Visualização compacta',
  fullScreen: 'Tela cheia',
  exitFullScreen: 'Sair da tela cheia',
  cantPlay: 'Este navegador não consegue reproduzir o formato deste vídeo. Baixe-o para assistir.',

  open: 'Abrir {name}',
  previousFile: 'Arquivo anterior',
  nextFile: 'Próximo arquivo',
  filePosition: 'Arquivo {number} de {total}',
  noPreview: 'Este arquivo não pode ser exibido aqui. Baixe-o para abrir.',
  download: 'Baixar',
} as const satisfies Translation<typeof en>
