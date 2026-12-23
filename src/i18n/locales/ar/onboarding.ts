import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'مرحبًا',
  notYou: 'ليس حسابك؟ تسجيل الخروج',
  stepOf: 'الخطوة {step} من {total}',
  saveFailed: 'تعذّر الحفظ. أعد المحاولة.',
  youTitle: `مرحبًا بك في ${siteConfig.name}`,
  yourName: 'اسمك',
  useCaseQuestion: 'لمن هذا المحتوى؟',
  useCaseCreator: 'لي',
  useCaseCreatorHint: 'أصنع المحتوى بنفسي',
  useCaseManager: 'لصنّاع محتوى أو علامات تجارية أديرها',
  useCaseManagerHint: 'وكالة أو إدارة أعمال',
  referralQuestion: `كيف سمعت عن ${siteConfig.name}؟`,
  referralPlaceholder: 'اختر إجابة',
  referralSearch: 'Google أو محرك بحث آخر',
  referralFriend: 'من الأصدقاء أو زملاء العمل',
  referralPodcast: 'بودكاست أو نشرة بريدية',
  referralOther: 'مصدر آخر',
  referralDetail: 'أين؟ (اختياري)',
  brandTitle: 'سمِّ علامتك التجارية',
  brandManagerSubtitle: 'اكتب اسم أول صانع محتوى أو علامة تجارية تديرها.',
  brandSubtitle: `هذا ما يصنع ${siteConfig.name} المحتوى من أجله.`,
  brandName: 'اسم العلامة التجارية',
  brandMoreLater: 'يمكنك إضافة المزيد من العلامات التجارية لاحقًا.',
  brandTaken: 'لديك علامة تجارية باسم {name} بالفعل.',
  connectTitle: 'اربط حسابات {brand}',
  connectSoon: 'ربط الحسابات متاح قريبًا.',
  connectSkip: 'تخطٍّ الآن',
} as const satisfies Translation<typeof en>
