import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'સ્વાગત છે',
  notYou: 'આ તમે નથી? લૉગ આઉટ કરો',
  stepOf: '{total}માંથી પગલું {step}',
  saveFailed: 'સેવ થઈ શક્યું નહીં. ફરી પ્રયાસ કરો.',
  youTitle: `${siteConfig.name}માં તમારું સ્વાગત છે`,
  yourName: 'તમારું નામ',
  useCaseQuestion: 'તમે કોના માટે કન્ટેન્ટ બનાવો છો?',
  useCaseCreator: 'મારા માટે',
  useCaseCreatorHint: 'હું જ ક્રિએટર છું',
  useCaseManager: 'હું મેનેજ કરું છું તે ક્રિએટર્સ કે બ્રાન્ડ માટે',
  useCaseManagerHint: 'એજન્સી અથવા મેનેજર',
  referralQuestion: `તમને ${siteConfig.name} વિશે કેવી રીતે જાણ થઈ?`,
  referralPlaceholder: 'એક પસંદ કરો',
  referralSearch: 'Google અથવા બીજું સર્ચ એન્જિન',
  referralFriend: 'મિત્ર અથવા સહકર્મી',
  referralPodcast: 'પૉડકાસ્ટ અથવા ન્યૂઝલેટર',
  referralOther: 'બીજે ક્યાંકથી',
  referralDetail: 'ક્યાંથી? (વૈકલ્પિક)',
  brandTitle: 'તમારી બ્રાન્ડને નામ આપો',
  brandManagerSubtitle: 'તમે મેનેજ કરો છો તે પહેલા ક્રિએટર અથવા બ્રાન્ડનું નામ આપો.',
  brandSubtitle: `${siteConfig.name} આના માટે કન્ટેન્ટ બનાવશે.`,
  brandName: 'બ્રાન્ડનું નામ',
  brandMoreLater: 'તમે પછીથી વધુ બ્રાન્ડ ઉમેરી શકો છો.',
  brandTaken: 'તમારી પાસે પહેલેથી {name} નામની બ્રાન્ડ છે.',
  connectTitle: '{brand}નાં એકાઉન્ટ કનેક્ટ કરો',
  connectSoon: 'એકાઉન્ટ કનેક્ટ કરવાની સુવિધા ટૂંક સમયમાં આવી રહી છે.',
  connectSkip: 'હમણાં છોડી દો',
} as const satisfies Translation<typeof en>
