import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'ચલાવો',
  pause: 'થોભાવો',
  mute: 'મ્યૂટ કરો',
  unmute: 'અનમ્યૂટ કરો',
  volume: 'વૉલ્યૂમ',
  seek: 'ટાઇમલાઇન પર આગળ-પાછળ જાઓ',
  position: '{total}માંથી {time}',
  speed: 'સ્પીડ {rate}×',
  wideView: 'પહોળો વ્યૂ',
  compactView: 'કૉમ્પેક્ટ વ્યૂ',
  fullScreen: 'ફુલ સ્ક્રીન',
  exitFullScreen: 'ફુલ સ્ક્રીનમાંથી બહાર નીકળો',
  cantPlay: 'આ બ્રાઉઝર આ વીડિયોનું ફૉર્મેટ ચલાવી શકતું નથી. તેને જોવા માટે ડાઉનલોડ કરો.',

  open: '{name} ખોલો',
  previousFile: 'પાછલી ફાઇલ',
  nextFile: 'આગલી ફાઇલ',
  filePosition: '{total}માંથી ફાઇલ {number}',
  noPreview: 'આ ફાઇલ અહીં બતાવી શકાતી નથી. તેને ખોલવા માટે ડાઉનલોડ કરો.',
  download: 'ડાઉનલોડ કરો',
} as const satisfies Translation<typeof en>
