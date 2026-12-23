import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'स्वागत है',
  notYou: 'यह आप नहीं हैं? लॉग आउट करें',
  stepOf: '{total} में से चरण {step}',
  saveFailed: 'सेव नहीं हो पाया। फिर से कोशिश करें।',
  youTitle: `${siteConfig.name} में आपका स्वागत है`,
  yourName: 'आपका नाम',
  useCaseQuestion: 'कॉन्टेंट किसके लिए बनाना है?',
  useCaseCreator: 'खुद के लिए',
  useCaseCreatorHint: 'क्रिएटर मैं ही हूँ',
  useCaseManager: 'मेरी देखरेख वाले क्रिएटर्स या ब्रांड के लिए',
  useCaseManagerHint: 'एजेंसी या मैनेजर',
  referralQuestion: `आपको ${siteConfig.name} के बारे में कैसे पता चला?`,
  referralPlaceholder: 'एक चुनें',
  referralSearch: 'Google या कोई और सर्च इंजन',
  referralFriend: 'किसी दोस्त या सहकर्मी से',
  referralPodcast: 'किसी पॉडकास्ट या न्यूज़लेटर से',
  referralOther: 'कहीं और से',
  referralDetail: 'कहाँ से? (वैकल्पिक)',
  brandTitle: 'अपने ब्रांड को नाम दें',
  brandManagerSubtitle: 'जिन क्रिएटर्स या ब्रांड का काम आपके पास है, उनमें से पहले का नाम डालें।',
  brandSubtitle: `${siteConfig.name} इसी के लिए कॉन्टेंट बनाएगा।`,
  brandName: 'ब्रांड का नाम',
  brandMoreLater: 'बाद में और ब्रांड जोड़े जा सकते हैं।',
  brandTaken: '{name} नाम का ब्रांड आपके पास पहले से है।',
  connectTitle: '{brand} के अकाउंट कनेक्ट करें',
  connectSoon: 'अकाउंट कनेक्ट करने की सुविधा जल्द आ रही है।',
  connectSkip: 'अभी छोड़ें',
} as const satisfies Translation<typeof en>
