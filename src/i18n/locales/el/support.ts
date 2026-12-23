import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'Χρειάζεστε βοήθεια; Στείλτε email στο <link>{email}</link>',
  founder: 'Ο ιδρυτής Thomas αναλαμβάνει προσωπικά κάθε περίπτωση.',
  bookCall: 'Προγραμματίστε μια κλήση',
} as const satisfies Translation<typeof en>
