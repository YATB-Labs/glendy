import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'ప్లే చేయండి',
  pause: 'పాజ్ చేయండి',
  mute: 'మ్యూట్ చేయండి',
  unmute: 'అన్‌మ్యూట్ చేయండి',
  volume: 'వాల్యూమ్',
  seek: 'వీడియో టైమ్‌లైన్',
  position: '{total}లో {time}',
  speed: 'వేగం {rate}×',
  wideView: 'వెడల్పు వీక్షణ',
  compactView: 'కాంపాక్ట్ వీక్షణ',
  fullScreen: 'ఫుల్ స్క్రీన్',
  exitFullScreen: 'ఫుల్ స్క్రీన్ నుండి బయటకు రండి',
  cantPlay: 'ఈ వీడియో ఫార్మాట్‌ను ఈ బ్రౌజర్‌లో ప్లే చేయడం కుదరదు. చూడటానికి దాన్ని డౌన్‌లోడ్ చేయండి.',

  open: '{name} తెరవండి',
  previousFile: 'మునుపటి ఫైల్',
  nextFile: 'తర్వాతి ఫైల్',
  filePosition: '{total}లో ఫైల్ {number}',
  noPreview: 'ఈ ఫైల్‌ను ఇక్కడ చూపించడం కుదరదు. తెరవడానికి దాన్ని డౌన్‌లోడ్ చేయండి.',
  download: 'డౌన్‌లోడ్ చేయండి',
} as const satisfies Translation<typeof en>
