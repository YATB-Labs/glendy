import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'പ്ലേ ചെയ്യുക',
  pause: 'താൽക്കാലികമായി നിർത്തുക',
  mute: 'മ്യൂട്ട് ചെയ്യുക',
  unmute: 'അൺമ്യൂട്ട് ചെയ്യുക',
  volume: 'വോളിയം',
  seek: 'വീഡിയോ ടൈംലൈൻ',
  position: '{time} / {total}',
  speed: 'വേഗത {rate}×',
  wideView: 'വീതിയുള്ള കാഴ്ച',
  compactView: 'ഒതുങ്ങിയ കാഴ്ച',
  fullScreen: 'ഫുൾ സ്ക്രീൻ',
  exitFullScreen: 'ഫുൾ സ്ക്രീനിൽ നിന്ന് പുറത്തുകടക്കുക',
  cantPlay: 'ഈ വീഡിയോയുടെ ഫോർമാറ്റ് ഈ ബ്രൗസറിൽ പ്ലേ ചെയ്യാൻ കഴിയില്ല. കാണാൻ ഇത് ഡൗൺലോഡ് ചെയ്യുക.',

  open: '{name} തുറക്കുക',
  previousFile: 'മുമ്പത്തെ ഫയൽ',
  nextFile: 'അടുത്ത ഫയൽ',
  filePosition: 'ഫയൽ {number} / {total}',
  noPreview: 'ഈ ഫയൽ ഇവിടെ കാണിക്കാൻ കഴിയില്ല. തുറക്കാൻ ഇത് ഡൗൺലോഡ് ചെയ്യുക.',
  download: 'ഡൗൺലോഡ് ചെയ്യുക',
} as const satisfies Translation<typeof en>
