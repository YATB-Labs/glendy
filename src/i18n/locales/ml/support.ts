import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'സഹായം വേണോ? <link>{email}</link> എന്ന വിലാസത്തിലേക്ക് ഇമെയിൽ അയയ്ക്കുക',
  founder: 'സ്ഥാപകനായ Thomas ഓരോ കേസും നേരിട്ട് കൈകാര്യം ചെയ്യുന്നു.',
  bookCall: 'കോൾ ബുക്ക് ചെയ്യുക',
} as const satisfies Translation<typeof en>
