import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'സ്വാഗതം',
  notYou: 'ഇത് നിങ്ങളല്ലേ? ലോഗൗട്ട് ചെയ്യുക',
  stepOf: 'ഘട്ടം {step} / {total}',
  saveFailed: 'സേവ് ചെയ്യാൻ കഴിഞ്ഞില്ല. വീണ്ടും ശ്രമിക്കുക.',
  youTitle: `${siteConfig.name}-യിലേക്ക് സ്വാഗതം`,
  yourName: 'നിങ്ങളുടെ പേര്',
  useCaseQuestion: 'നിങ്ങൾ ആർക്കുവേണ്ടിയാണ് കണ്ടന്റ് ഉണ്ടാക്കുന്നത്?',
  useCaseCreator: 'എനിക്കുവേണ്ടി',
  useCaseCreatorHint: 'ഞാനാണ് ക്രിയേറ്റർ',
  useCaseManager: 'ഞാൻ മാനേജ് ചെയ്യുന്ന ക്രിയേറ്റർമാർ അല്ലെങ്കിൽ ബ്രാൻഡുകൾ',
  useCaseManagerHint: 'ഏജൻസി അല്ലെങ്കിൽ മാനേജർ',
  referralQuestion: `${siteConfig.name}-യെക്കുറിച്ച് നിങ്ങൾ എങ്ങനെയാണ് അറിഞ്ഞത്?`,
  referralPlaceholder: 'ഒരെണ്ണം തിരഞ്ഞെടുക്കുക',
  referralSearch: 'Google അല്ലെങ്കിൽ മറ്റൊരു സെർച്ച് എഞ്ചിൻ',
  referralFriend: 'സുഹൃത്ത് അല്ലെങ്കിൽ സഹപ്രവർത്തകർ',
  referralPodcast: 'ഒരു പോഡ്‌കാസ്റ്റ് അല്ലെങ്കിൽ ന്യൂസ്‌ലെറ്റർ',
  referralOther: 'മറ്റെവിടെയെങ്കിലും',
  referralDetail: 'എവിടെ? (ഓപ്ഷണൽ)',
  brandTitle: 'നിങ്ങളുടെ ബ്രാൻഡിന് പേര് നൽകുക',
  brandManagerSubtitle: 'നിങ്ങൾ മാനേജ് ചെയ്യുന്ന ആദ്യത്തെ ക്രിയേറ്ററുടെയോ ബ്രാൻഡിന്റെയോ പേര് നൽകുക.',
  brandSubtitle: `ഇതിനുവേണ്ടിയാണ് ${siteConfig.name} കണ്ടന്റ് ഉണ്ടാക്കുന്നത്.`,
  brandName: 'ബ്രാൻഡിന്റെ പേര്',
  brandMoreLater: 'കൂടുതൽ ബ്രാൻഡുകൾ പിന്നീട് ചേർക്കാം.',
  brandTaken: '{name} എന്ന പേരിൽ നിങ്ങൾക്ക് ഇപ്പോൾത്തന്നെ ഒരു ബ്രാൻഡുണ്ട്.',
  connectTitle: '{brand} ബ്രാൻഡിന്റെ അക്കൗണ്ടുകൾ കണക്റ്റ് ചെയ്യുക',
  connectSoon: 'അക്കൗണ്ട് കണക്ഷനുകൾ ഉടൻ വരുന്നു.',
  connectSkip: 'ഇപ്പോൾ ഒഴിവാക്കുക',
} as const satisfies Translation<typeof en>
