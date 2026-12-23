import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'வரவேற்கிறோம்',
  notYou: 'நீங்கள் இல்லையா? வெளியேறவும்',
  stepOf: 'படி {step} / {total}',
  saveFailed: 'சேமிக்க முடியவில்லை. மீண்டும் முயலவும்.',
  youTitle: `${siteConfig.name}-க்கு வரவேற்கிறோம்`,
  yourName: 'உங்கள் பெயர்',
  useCaseQuestion: 'யாருக்காக உள்ளடக்கம் உருவாக்குகிறீர்கள்?',
  useCaseCreator: 'எனக்காக',
  useCaseCreatorHint: 'நானே கிரியேட்டர்',
  useCaseManager: 'நான் நிர்வகிக்கும் கிரியேட்டர்கள் அல்லது பிராண்டுகளுக்காக',
  useCaseManagerHint: 'ஏஜென்சி அல்லது மேலாளர்',
  referralQuestion: `${siteConfig.name} பற்றி எப்படி அறிந்தீர்கள்?`,
  referralPlaceholder: 'ஒன்றைத் தேர்வுசெய்க',
  referralSearch: 'Google அல்லது வேறு தேடுபொறி',
  referralFriend: 'நண்பர் அல்லது சக பணியாளர்',
  referralPodcast: 'பாட்காஸ்ட் அல்லது செய்திமடல்',
  referralOther: 'வேறு இடத்தில்',
  referralDetail: 'எங்கே? (விரும்பினால்)',
  brandTitle: 'உங்கள் பிராண்டுக்குப் பெயரிடவும்',
  brandManagerSubtitle: 'நீங்கள் நிர்வகிக்கும் முதல் கிரியேட்டர் அல்லது பிராண்டின் பெயரை உள்ளிடவும்.',
  brandSubtitle: `${siteConfig.name} இதற்காகத்தான் உள்ளடக்கத்தை உருவாக்கும்.`,
  brandName: 'பிராண்டின் பெயர்',
  brandMoreLater: 'பிறகு மேலும் பிராண்டுகளைச் சேர்க்கலாம்.',
  brandTaken: '{name} என்ற பெயரில் ஏற்கெனவே உங்களுக்கு ஒரு பிராண்டு உள்ளது.',
  connectTitle: '{brand} பிராண்டின் கணக்குகளை இணைக்கவும்',
  connectSoon: 'கணக்குகளை இணைக்கும் வசதி விரைவில் வருகிறது.',
  connectSkip: 'இப்போதைக்குத் தவிர்',
} as const satisfies Translation<typeof en>
