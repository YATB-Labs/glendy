import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'स्वागत आहे',
  notYou: 'हे तुम्ही नाही? लॉग आउट करा',
  stepOf: '{total} पैकी पायरी {step}',
  saveFailed: 'सेव्ह करता आले नाही. पुन्हा प्रयत्न करा.',
  youTitle: `${siteConfig.name} मध्ये स्वागत आहे`,
  yourName: 'तुमचे नाव',
  useCaseQuestion: 'तुम्ही कोणासाठी कंटेंट बनवता?',
  useCaseCreator: 'स्वतःसाठी',
  useCaseCreatorHint: 'मीच क्रिएटर आहे',
  useCaseManager: 'मी मॅनेज करत असलेले क्रिएटर्स किंवा ब्रँड',
  useCaseManagerHint: 'एजन्सी किंवा मॅनेजर',
  referralQuestion: `तुम्हाला ${siteConfig.name} बद्दल कसे कळले?`,
  referralPlaceholder: 'एक निवडा',
  referralSearch: 'Google किंवा दुसरे सर्च इंजिन',
  referralFriend: 'मित्र, मैत्रीण किंवा सहकारी',
  referralPodcast: 'पॉडकास्ट किंवा न्यूजलेटर',
  referralOther: 'दुसरीकडे कुठेतरी',
  referralDetail: 'कुठे? (ऐच्छिक)',
  brandTitle: 'तुमच्या ब्रँडला नाव द्या',
  brandManagerSubtitle: 'तुम्ही मॅनेज करत असलेल्या पहिल्या क्रिएटरचे किंवा ब्रँडचे नाव द्या.',
  brandSubtitle: `${siteConfig.name} यासाठी कंटेंट बनवते.`,
  brandName: 'ब्रँडचे नाव',
  brandMoreLater: 'तुम्ही नंतर आणखी ब्रँड जोडू शकता.',
  brandTaken: 'तुमच्याकडे {name} नावाचा ब्रँड आधीच आहे.',
  connectTitle: '{brand} ची खाती कनेक्ट करा',
  connectSoon: 'खाती कनेक्ट करण्याची सुविधा लवकरच येत आहे.',
  connectSkip: 'सध्या वगळा',
} as const satisfies Translation<typeof en>
