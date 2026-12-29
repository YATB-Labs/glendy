import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'ਚਲਾਓ',
  pause: 'ਰੋਕੋ',
  mute: 'ਮਿਊਟ ਕਰੋ',
  unmute: 'ਅਨਮਿਊਟ ਕਰੋ',
  volume: 'ਵੌਲਿਊਮ',
  seek: 'ਟਾਈਮਲਾਈਨ ’ਤੇ ਅੱਗੇ-ਪਿੱਛੇ ਜਾਓ',
  position: '{total} ਵਿੱਚੋਂ {time}',
  speed: 'ਸਪੀਡ {rate}×',
  wideView: 'ਚੌੜਾ ਵਿਊ',
  compactView: 'ਕੰਪੈਕਟ ਵਿਊ',
  fullScreen: 'ਫੁੱਲ ਸਕ੍ਰੀਨ',
  exitFullScreen: 'ਫੁੱਲ ਸਕ੍ਰੀਨ ਤੋਂ ਬਾਹਰ ਆਓ',
  cantPlay: 'ਇਹ ਬ੍ਰਾਊਜ਼ਰ ਇਸ ਵੀਡੀਓ ਦਾ ਫਾਰਮੈਟ ਨਹੀਂ ਚਲਾ ਸਕਦਾ। ਇਸ ਨੂੰ ਦੇਖਣ ਲਈ ਡਾਊਨਲੋਡ ਕਰੋ।',

  open: '{name} ਖੋਲ੍ਹੋ',
  previousFile: 'ਪਿਛਲੀ ਫ਼ਾਈਲ',
  nextFile: 'ਅਗਲੀ ਫ਼ਾਈਲ',
  filePosition: '{total} ਵਿੱਚੋਂ ਫ਼ਾਈਲ {number}',
  noPreview: 'ਇਹ ਫ਼ਾਈਲ ਇੱਥੇ ਨਹੀਂ ਦਿਖਾਈ ਜਾ ਸਕਦੀ। ਇਸ ਨੂੰ ਖੋਲ੍ਹਣ ਲਈ ਡਾਊਨਲੋਡ ਕਰੋ।',
  download: 'ਡਾਊਨਲੋਡ ਕਰੋ',
} as const satisfies Translation<typeof en>
