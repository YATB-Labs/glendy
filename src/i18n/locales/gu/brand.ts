import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'રંગો',
  noColors: 'હજી કોઈ બ્રાન્ડ રંગ નથી.',
  colorList: 'બ્રાન્ડના રંગો',
  removeColor: 'રંગ {color} દૂર કરો',
  pickColorTitle: 'રંગ પસંદ કરો',
  pickColor: 'બ્રાન્ડનો રંગ પસંદ કરો',
  colorHex: 'બ્રાન્ડના રંગનો hex કોડ',
  addColor: 'રંગ ઉમેરો',
  errorHex: '#548cff જેવો 6 અંકનો hex કોડ લખો.',
  errorTooMany: 'તમે બ્રાન્ડના વધુમાં વધુ {max} રંગ સેવ કરી શકો છો.',
  errorSave: 'તમારી બ્રાન્ડ કિટ સેવ થઈ શકી નહીં. ફરી પ્રયાસ કરો.',
  fonts: 'ફૉન્ટ',
  noFonts: 'હજી કોઈ બ્રાન્ડ ફૉન્ટ નથી.',
  fontList: 'બ્રાન્ડના ફૉન્ટ',
  removeFont: 'ફૉન્ટ {font} દૂર કરો',
  chooseFonts: 'બ્રાન્ડના ફૉન્ટ પસંદ કરો',
  pickFonts: 'બ્રાન્ડના ફૉન્ટ પસંદ કરો',
} as const satisfies Translation<typeof en>
