import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'Mga kulay',
  noColors: 'Wala pang kulay ng brand.',
  colorList: 'Mga kulay ng brand',
  removeColor: 'Alisin ang kulay na {color}',
  pickColorTitle: 'Pumili ng kulay',
  pickColor: 'Pumili ng kulay ng brand',
  colorHex: 'Hex ng kulay ng brand',
  addColor: 'Magdagdag ng kulay',
  errorHex: 'Maglagay ng 6 na digit na hex na kulay tulad ng #548cff.',
  errorTooMany: 'Hanggang {max} kulay ng brand ang puwede mong i-save.',
  errorSave: 'Hindi na-save ang brand kit mo. Subukan ulit.',
  fonts: 'Mga font',
  noFonts: 'Wala pang font ng brand.',
  fontList: 'Mga font ng brand',
  removeFont: 'Alisin ang font na {font}',
  chooseFonts: 'Piliin ang mga font ng brand',
  pickFonts: 'Pumili ng mga font ng brand',
} as const satisfies Translation<typeof en>
