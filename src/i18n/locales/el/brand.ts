import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'Χρώματα',
  noColors: 'Κανένα χρώμα ακόμη.',
  colorList: 'Χρώματα του brand',
  removeColor: 'Αφαίρεση χρώματος {color}',
  pickColorTitle: 'Επιλέξτε χρώμα',
  pickColor: 'Επιλογή χρώματος του brand',
  colorHex: 'Κωδικός hex χρώματος του brand',
  addColor: 'Προσθήκη χρώματος',
  errorHex: 'Πληκτρολογήστε 6ψήφιο χρώμα hex, όπως #548cff.',
  errorTooMany: 'Μπορείτε να αποθηκεύσετε έως {max} χρώματα του brand.',
  errorSave: 'Δεν ήταν δυνατή η αποθήκευση του κιτ brand. Δοκιμάστε ξανά.',
  fonts: 'Γραμματοσειρές',
  noFonts: 'Καμία γραμματοσειρά ακόμη.',
  fontList: 'Γραμματοσειρές του brand',
  removeFont: 'Αφαίρεση γραμματοσειράς {font}',
  chooseFonts: 'Επιλέξτε γραμματοσειρές του brand',
  pickFonts: 'Επιλογή γραμματοσειρών του brand',
} as const satisfies Translation<typeof en>
