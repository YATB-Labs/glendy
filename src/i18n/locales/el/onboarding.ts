import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'Καλώς ήρθατε',
  notYou: 'Δεν είστε εσείς; Αποσύνδεση',
  stepOf: 'Βήμα {step} από {total}',
  saveFailed: 'Η αποθήκευση απέτυχε. Δοκιμάστε ξανά.',
  youTitle: `Καλώς ήρθατε στο ${siteConfig.name}`,
  yourName: 'Το όνομά σας',
  useCaseQuestion: 'Για ποιον φτιάχνετε περιεχόμενο;',
  useCaseCreator: 'Για μένα',
  useCaseCreatorHint: 'Το περιεχόμενο είναι δικό μου',
  useCaseManager: 'Για δημιουργούς ή brand που διαχειρίζομαι',
  useCaseManagerHint: 'Εταιρεία ή manager',
  referralQuestion: `Πώς μάθατε για το ${siteConfig.name};`,
  referralPlaceholder: 'Επιλέξτε',
  referralSearch: 'Από το Google ή άλλη μηχανή αναζήτησης',
  referralFriend: 'Από τον κύκλο μου ή τη δουλειά',
  referralPodcast: 'Από podcast ή newsletter',
  referralOther: 'Από αλλού',
  referralDetail: 'Από πού; (προαιρετικό)',
  brandTitle: 'Δώστε όνομα στο brand σας',
  brandManagerSubtitle: 'Γράψτε το όνομα του πρώτου δημιουργού ή brand που διαχειρίζεστε.',
  brandSubtitle: `Για αυτό φτιάχνει περιεχόμενο το ${siteConfig.name}.`,
  brandName: 'Όνομα brand',
  brandMoreLater: 'Μπορείτε να προσθέσετε κι άλλα brand αργότερα.',
  brandTaken: 'Έχετε ήδη ένα brand με το όνομα {name}.',
  connectTitle: 'Συνδέστε τους λογαριασμούς του brand {brand}',
  connectSoon: 'Η σύνδεση λογαριασμών έρχεται σύντομα.',
  connectSkip: 'Παράλειψη προς το παρόν',
} as const satisfies Translation<typeof en>
