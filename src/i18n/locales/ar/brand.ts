import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'الألوان',
  noColors: 'لا توجد ألوان للعلامة التجارية بعد.',
  colorList: 'ألوان العلامة التجارية',
  removeColor: 'إزالة اللون {color}',
  pickColorTitle: 'اختيار لون',
  pickColor: 'اختيار لون العلامة التجارية',
  colorHex: 'رمز لون العلامة (hex)',
  addColor: 'إضافة لون',
  errorHex: 'أدخل رمز لون hex من 6 خانات، مثل #548cff.',
  errorTooMany: 'الحد الأقصى لألوان العلامة التجارية هو {max}.',
  errorSave: 'تعذّر حفظ هويتك البصرية. أعد المحاولة.',
  fonts: 'الخطوط',
  noFonts: 'لا توجد خطوط للعلامة التجارية بعد.',
  fontList: 'خطوط العلامة التجارية',
  removeFont: 'إزالة الخط {font}',
  chooseFonts: 'اختر خطوط العلامة التجارية',
  pickFonts: 'اختيار خطوط العلامة التجارية',
} as const satisfies Translation<typeof en>
