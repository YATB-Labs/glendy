import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'प्ले करा',
  pause: 'थांबवा',
  mute: 'म्यूट करा',
  unmute: 'अनम्यूट करा',
  volume: 'आवाज',
  seek: 'टाइमलाइनवर पुढे-मागे जा',
  position: '{total} पैकी {time}',
  speed: 'वेग {rate}×',
  wideView: 'रुंद व्ह्यू',
  compactView: 'कॉम्पॅक्ट व्ह्यू',
  fullScreen: 'फुल स्क्रीन',
  exitFullScreen: 'फुल स्क्रीनमधून बाहेर पडा',
  cantPlay: 'हा ब्राउझर या व्हिडिओचा फॉरमॅट प्ले करू शकत नाही. तो पाहण्यासाठी डाउनलोड करा.',

  open: '{name} उघडा',
  previousFile: 'मागची फाइल',
  nextFile: 'पुढची फाइल',
  filePosition: '{total} पैकी फाइल {number}',
  noPreview: 'ही फाइल इथे दाखवता येत नाही. ती उघडण्यासाठी डाउनलोड करा.',
  download: 'डाउनलोड करा',
} as const satisfies Translation<typeof en>
