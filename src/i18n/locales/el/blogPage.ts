import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'Blog',
  pageTitle: `Blog | ${siteConfig.name}`,
  description: `Οδηγοί από το ${siteConfig.name} για δημιουργούς: πώς να μετατρέπετε βίντεο σε καρουζέλ και να αυξάνετε το κοινό σας στο Instagram και το TikTok.`,
  siteName: `Blog του ${siteConfig.name}`,
  category: 'Κατηγορία',
  search: 'Αναζήτηση άρθρων',
  searchPlaceholder: 'Αναζήτηση',
  empty: 'Δεν υπάρχουν ακόμη άρθρα',
  noMatches: 'Κανένα άρθρο δεν ταιριάζει με την αναζήτησή σας. Καθαρίστε τα φίλτρα για να τα δείτε όλα.',
  minRead: 'Ανάγνωση {minutes} λεπτών',
  ctaHeadline: 'Δημοσιεύστε περισσότερα. Μεγαλώστε πιο γρήγορα. Δουλέψτε λιγότερο.',
  breadcrumb: 'Διαδρομή πλοήγησης',
  breadcrumbBlog: 'blog',
  contents: 'Πίνακας περιεχομένων',
  onThisPage: 'Σε αυτή τη σελίδα',
  published: 'Δημοσίευση: {date}',
  updated: 'Ενημέρωση: {date}',
  tldr: 'Με λίγα λόγια',
  faq: 'Συχνές ερωτήσεις',
  related: 'Σχετικά άρθρα',
  ratio: 'Αναλογία διαστάσεων',
  ratioLandscape: 'Οριζόντιο',
  ratioSquare: 'Τετράγωνο',
  ratioPortrait: 'Κατακόρυφο',
  ratioTallest: 'Το πιο ψηλό',
} as const satisfies Translation<typeof en>
