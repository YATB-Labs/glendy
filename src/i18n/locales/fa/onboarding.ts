import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'خوش آمدید',
  notYou: 'شما نیستید؟ خروج از حساب',
  stepOf: 'مرحله {step} از {total}',
  saveFailed: 'ذخیره نشد. دوباره امتحان کنید.',
  youTitle: `به ${siteConfig.name} خوش آمدید`,
  yourName: 'نام شما',
  useCaseQuestion: 'برای چه کسی محتوا می‌سازید؟',
  useCaseCreator: 'خودم',
  useCaseCreatorHint: 'سازنده محتوا خودم هستم',
  useCaseManager: 'سازندگان یا برندهایی که مدیریت می‌کنم',
  useCaseManagerHint: 'آژانس یا مدیر',
  referralQuestion: `چطور با ${siteConfig.name} آشنا شدید؟`,
  referralPlaceholder: 'یکی را انتخاب کنید',
  referralSearch: 'Google یا موتور جستجوی دیگر',
  referralFriend: 'دوست یا همکار',
  referralPodcast: 'پادکست یا خبرنامه',
  referralOther: 'جای دیگر',
  referralDetail: 'کجا؟ (اختیاری)',
  brandTitle: 'برندتان را نام‌گذاری کنید',
  brandManagerSubtitle: 'نام اولین سازنده یا برندی را که مدیریت می‌کنید بنویسید.',
  brandSubtitle: `${siteConfig.name} برای این برند محتوا می‌سازد.`,
  brandName: 'نام برند',
  brandMoreLater: 'بعداً می‌توانید برندهای بیشتری اضافه کنید.',
  brandTaken: 'از قبل برندی به نام {name} دارید.',
  connectTitle: 'حساب‌های {brand} را متصل کنید',
  connectSoon: 'اتصال حساب‌ها به‌زودی اضافه می‌شود.',
  connectSkip: 'فعلاً رد شوید',
} as const satisfies Translation<typeof en>
