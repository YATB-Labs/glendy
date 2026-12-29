import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'चलाएँ',
  pause: 'रोकें',
  mute: 'म्यूट करें',
  unmute: 'अनम्यूट करें',
  volume: 'वॉल्यूम',
  seek: 'टाइमलाइन पर आगे-पीछे जाएँ',
  position: '{total} में से {time}',
  speed: 'स्पीड {rate}×',
  wideView: 'चौड़ा व्यू',
  compactView: 'कॉम्पैक्ट व्यू',
  fullScreen: 'फ़ुल स्क्रीन',
  exitFullScreen: 'फ़ुल स्क्रीन से बाहर निकलें',
  cantPlay: 'यह ब्राउज़र इस वीडियो का फ़ॉर्मैट नहीं चला सकता। इसे देखने के लिए डाउनलोड करें।',

  open: '{name} खोलें',
  previousFile: 'पिछली फ़ाइल',
  nextFile: 'अगली फ़ाइल',
  filePosition: '{total} में से फ़ाइल {number}',
  noPreview: 'यह फ़ाइल यहाँ नहीं दिखाई जा सकती। इसे खोलने के लिए डाउनलोड करें।',
  download: 'डाउनलोड करें',
} as const satisfies Translation<typeof en>
