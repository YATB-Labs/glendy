import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'خوش آمدید',
  notYou: 'یہ آپ نہیں؟ لاگ آؤٹ کریں',
  stepOf: 'مرحلہ {step} از {total}',
  saveFailed: 'محفوظ نہیں ہو سکا۔ دوبارہ کوشش کریں۔',
  youTitle: `${siteConfig.name} میں خوش آمدید`,
  yourName: 'آپ کا نام',
  useCaseQuestion: 'آپ کس کے لیے کانٹینٹ بناتے ہیں؟',
  useCaseCreator: 'اپنے لیے',
  useCaseCreatorHint: 'میں ہی کریئیٹر ہوں',
  useCaseManager: 'میرے زیرِ انتظام کریئیٹرز یا برانڈز کے لیے',
  useCaseManagerHint: 'ایجنسی یا مینیجر',
  referralQuestion: `آپ کو ${siteConfig.name} کے بارے میں کیسے پتا چلا؟`,
  referralPlaceholder: 'ایک منتخب کریں',
  referralSearch: 'Google یا کوئی اور سرچ انجن',
  referralFriend: 'دوست یا ساتھی',
  referralPodcast: 'پوڈکاسٹ یا نیوز لیٹر',
  referralOther: 'کہیں اور سے',
  referralDetail: 'کہاں سے؟ (اختیاری)',
  brandTitle: 'اپنے برانڈ کو نام دیں',
  brandManagerSubtitle: 'اپنے زیرِ انتظام پہلے کریئیٹر یا برانڈ کا نام لکھیں۔',
  brandSubtitle: `${siteConfig.name} اسی کے لیے کانٹینٹ بناتا ہے۔`,
  brandName: 'برانڈ کا نام',
  brandMoreLater: 'آپ بعد میں مزید برانڈز شامل کر سکتے ہیں۔',
  brandTaken: 'آپ کے پاس {name} نام کا برانڈ پہلے سے موجود ہے۔',
  connectTitle: '{brand} کے اکاؤنٹس منسلک کریں',
  connectSoon: 'اکاؤنٹس منسلک کرنے کی سہولت جلد آ رہی ہے۔',
  connectSkip: 'فی الحال چھوڑیں',
} as const satisfies Translation<typeof en>
