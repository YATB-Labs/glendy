import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'இயக்கு',
  pause: 'இடைநிறுத்து',
  mute: 'ஒலியை முடக்கு',
  unmute: 'ஒலியை இயக்கு',
  volume: 'ஒலியளவு',
  seek: 'வீடியோ டைம்லைன்',
  position: '{time} / {total}',
  speed: 'வேகம் {rate}×',
  wideView: 'அகலக் காட்சி',
  compactView: 'சிறிய காட்சி',
  fullScreen: 'முழுத்திரை',
  exitFullScreen: 'முழுத்திரையிலிருந்து வெளியேறு',
  cantPlay: 'இந்த வீடியோவின் வடிவத்தை இந்த உலாவியில் இயக்க முடியாது. பார்க்க, அதைப் பதிவிறக்கவும்.',

  open: '{name} ஃபைலைத் திற',
  previousFile: 'முந்தைய ஃபைல்',
  nextFile: 'அடுத்த ஃபைல்',
  filePosition: 'ஃபைல் {number} / {total}',
  noPreview: 'இந்த ஃபைலை இங்கே காட்ட முடியாது. திறக்க, அதைப் பதிவிறக்கவும்.',
  download: 'பதிவிறக்கு',
} as const satisfies Translation<typeof en>
