import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'ਜੀ ਆਇਆਂ ਨੂੰ',
  notYou: 'ਇਹ ਤੁਸੀਂ ਨਹੀਂ? ਲੌਗ ਆਊਟ ਕਰੋ',
  stepOf: '{total} ਵਿੱਚੋਂ ਕਦਮ {step}',
  saveFailed: 'ਸੇਵ ਨਹੀਂ ਹੋ ਸਕਿਆ। ਦੁਬਾਰਾ ਕੋਸ਼ਿਸ਼ ਕਰੋ।',
  youTitle: `${siteConfig.name} ਵਿੱਚ ਜੀ ਆਇਆਂ ਨੂੰ`,
  yourName: 'ਤੁਹਾਡਾ ਨਾਂ',
  useCaseQuestion: 'ਤੁਸੀਂ ਕਿਸ ਲਈ ਕੰਟੈਂਟ ਬਣਾ ਰਹੇ ਹੋ?',
  useCaseCreator: 'ਆਪਣੇ ਲਈ',
  useCaseCreatorHint: 'ਕ੍ਰੀਏਟਰ ਮੈਂ ਹੀ ਹਾਂ',
  useCaseManager: 'ਮੇਰੇ ਵੱਲੋਂ ਸੰਭਾਲੇ ਜਾਂਦੇ ਕ੍ਰੀਏਟਰਾਂ ਜਾਂ ਬ੍ਰਾਂਡਾਂ ਲਈ',
  useCaseManagerHint: 'ਏਜੰਸੀ ਜਾਂ ਮੈਨੇਜਰ',
  referralQuestion: `ਤੁਹਾਨੂੰ ${siteConfig.name} ਬਾਰੇ ਕਿੱਥੋਂ ਪਤਾ ਲੱਗਾ?`,
  referralPlaceholder: 'ਇੱਕ ਚੁਣੋ',
  referralSearch: 'Google ਜਾਂ ਕੋਈ ਹੋਰ ਸਰਚ ਇੰਜਣ',
  referralFriend: 'ਕੋਈ ਦੋਸਤ ਜਾਂ ਸਹਿਕਰਮੀ',
  referralPodcast: 'ਪੌਡਕਾਸਟ ਜਾਂ ਨਿਊਜ਼ਲੈਟਰ',
  referralOther: 'ਕਿਤੋਂ ਹੋਰ',
  referralDetail: 'ਕਿੱਥੋਂ? (ਵਿਕਲਪਿਕ)',
  brandTitle: 'ਆਪਣੇ ਬ੍ਰਾਂਡ ਨੂੰ ਨਾਂ ਦਿਓ',
  brandManagerSubtitle: 'ਉਸ ਪਹਿਲੇ ਕ੍ਰੀਏਟਰ ਜਾਂ ਬ੍ਰਾਂਡ ਦਾ ਨਾਂ ਲਿਖੋ ਜਿਸ ਨੂੰ ਤੁਸੀਂ ਮੈਨੇਜ ਕਰਦੇ ਹੋ।',
  brandSubtitle: `${siteConfig.name} ਇਸੇ ਲਈ ਕੰਟੈਂਟ ਬਣਾਉਂਦਾ ਹੈ।`,
  brandName: 'ਬ੍ਰਾਂਡ ਦਾ ਨਾਂ',
  brandMoreLater: 'ਹੋਰ ਬ੍ਰਾਂਡ ਤੁਸੀਂ ਬਾਅਦ ਵਿੱਚ ਜੋੜ ਸਕਦੇ ਹੋ।',
  brandTaken: 'ਤੁਹਾਡੇ ਕੋਲ {name} ਨਾਂ ਦਾ ਬ੍ਰਾਂਡ ਪਹਿਲਾਂ ਹੀ ਹੈ।',
  connectTitle: '{brand} ਦੇ ਖਾਤੇ ਕਨੈਕਟ ਕਰੋ',
  connectSoon: 'ਖਾਤੇ ਕਨੈਕਟ ਕਰਨ ਦੀ ਸਹੂਲਤ ਜਲਦ ਆ ਰਹੀ ਹੈ।',
  connectSkip: 'ਹਾਲੇ ਛੱਡੋ',
} as const satisfies Translation<typeof en>
