import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'ബ്ലോഗ്',
  pageTitle: `ബ്ലോഗ് | ${siteConfig.name}`,
  description: `വീഡിയോകൾ കറൗസലുകളാക്കാനും Instagram-ലും TikTok-ലും വളരാനും ക്രിയേറ്റർമാർക്കുള്ള ഗൈഡുകൾ, ${siteConfig.name}-യിൽ നിന്ന്.`,
  siteName: `${siteConfig.name} ബ്ലോഗ്`,
  category: 'വിഭാഗം',
  search: 'പോസ്റ്റുകൾ തിരയുക',
  searchPlaceholder: 'തിരയുക',
  empty: 'ഇതുവരെ പോസ്റ്റുകളില്ല',
  noMatches: 'നിങ്ങളുടെ തിരയലുമായി പൊരുത്തപ്പെടുന്ന പോസ്റ്റുകളില്ല. എല്ലാ പോസ്റ്റുകളും കാണാൻ ഫിൽട്ടറുകൾ മായ്ക്കുക.',
  minRead: '{minutes} മിനിറ്റ് വായന',
  ctaHeadline: 'കൂടുതൽ പോസ്റ്റ് ചെയ്യൂ. വേഗത്തിൽ വളരൂ. ജോലി കുറയ്ക്കൂ.',
  breadcrumb: 'നാവിഗേഷൻ പാത',
  breadcrumbBlog: 'ബ്ലോഗ്',
  contents: 'ഉള്ളടക്കപ്പട്ടിക',
  onThisPage: 'ഈ പേജിൽ',
  published: 'പ്രസിദ്ധീകരിച്ചത് {date}',
  updated: 'അപ്‌ഡേറ്റ് ചെയ്തത് {date}',
  tldr: 'ചുരുക്കത്തിൽ',
  faq: 'പതിവ് ചോദ്യങ്ങൾ',
  related: 'ബന്ധപ്പെട്ട പോസ്റ്റുകൾ',
  ratio: 'വീക്ഷണാനുപാതം',
  ratioLandscape: 'ലാൻഡ്‌സ്‌കേപ്പ്',
  ratioSquare: 'ചതുരം',
  ratioPortrait: 'പോർട്രെയ്റ്റ്',
  ratioTallest: 'ഏറ്റവും ഉയരമുള്ളത്',
} as const satisfies Translation<typeof en>
