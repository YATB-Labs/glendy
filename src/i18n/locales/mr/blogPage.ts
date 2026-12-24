import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'ब्लॉग',
  pageTitle: `ब्लॉग | ${siteConfig.name}`,
  description: `व्हिडिओंचे कॅरोसेल कसे बनवायचे आणि Instagram व TikTok वर कसे वाढायचे, यासाठी ${siteConfig.name} कडून क्रिएटर्ससाठी मार्गदर्शक.`,
  siteName: `${siteConfig.name} ब्लॉग`,
  category: 'श्रेणी',
  search: 'लेख शोधा',
  searchPlaceholder: 'शोधा',
  empty: 'अजून लेख नाहीत',
  noMatches: 'तुमच्या शोधाशी जुळणारे लेख नाहीत. सर्व लेख पाहण्यासाठी फिल्टर काढा.',
  minRead: '{minutes} मिनिटांचे वाचन',
  ctaHeadline: 'जास्त पोस्ट करा. वेगाने वाढा. कमी काम करा.',
  breadcrumb: 'ब्रेडक्रंब',
  breadcrumbBlog: 'ब्लॉग',
  contents: 'अनुक्रमणिका',
  onThisPage: 'या पेजवर',
  published: '{date} रोजी प्रकाशित',
  updated: '{date} रोजी अपडेट केले',
  tldr: 'थोडक्यात',
  faq: 'प्रश्नोत्तरे',
  related: 'संबंधित लेख',
  ratio: 'आस्पेक्ट रेशो',
  ratioLandscape: 'लँडस्केप',
  ratioSquare: 'चौरस',
  ratioPortrait: 'पोर्ट्रेट',
  ratioTallest: 'सर्वात उंच',
} as const satisfies Translation<typeof en>
