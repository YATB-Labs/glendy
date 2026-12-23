import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'స్వాగతం',
  notYou: 'ఇది మీరు కాదా? లాగ్ అవుట్ చేయండి',
  stepOf: '{total}లో దశ {step}',
  saveFailed: 'సేవ్ చేయలేకపోయాం. మళ్లీ ప్రయత్నించండి.',
  youTitle: `${siteConfig.name}కి స్వాగతం`,
  yourName: 'మీ పేరు',
  useCaseQuestion: 'మీరు ఎవరి కోసం కంటెంట్ తయారు చేస్తున్నారు?',
  useCaseCreator: 'నా కోసమే',
  useCaseCreatorHint: 'నేనే క్రియేటర్‌ని',
  useCaseManager: 'నేను నిర్వహించే క్రియేటర్‌లు లేదా బ్రాండ్‌లు',
  useCaseManagerHint: 'ఏజెన్సీ లేదా మేనేజర్',
  referralQuestion: `${siteConfig.name} గురించి మీకు ఎలా తెలిసింది?`,
  referralPlaceholder: 'ఒకటి ఎంచుకోండి',
  referralSearch: 'Google లేదా మరో సెర్చ్ ఇంజిన్',
  referralFriend: 'స్నేహితులు లేదా సహోద్యోగులు',
  referralPodcast: 'పాడ్‌కాస్ట్ లేదా న్యూస్‌లెటర్',
  referralOther: 'మరెక్కడైనా',
  referralDetail: 'ఎక్కడ? (ఐచ్ఛికం)',
  brandTitle: 'మీ బ్రాండ్‌కు పేరు పెట్టండి',
  brandManagerSubtitle: 'మీరు నిర్వహించే మొదటి క్రియేటర్ లేదా బ్రాండ్ పేరు ఇవ్వండి.',
  brandSubtitle: `${siteConfig.name} దీని కోసమే కంటెంట్ తయారు చేస్తుంది.`,
  brandName: 'బ్రాండ్ పేరు',
  brandMoreLater: 'మీరు తర్వాత మరిన్ని బ్రాండ్‌లను జోడించవచ్చు.',
  brandTaken: '{name} పేరుతో మీకు ఇప్పటికే ఒక బ్రాండ్ ఉంది.',
  connectTitle: '{brand} బ్రాండ్ ఖాతాలను కనెక్ట్ చేయండి',
  connectSoon: 'ఖాతాలను కనెక్ట్ చేసే సదుపాయం త్వరలో వస్తోంది.',
  connectSkip: 'ప్రస్తుతానికి దాటవేయండి',
} as const satisfies Translation<typeof en>
