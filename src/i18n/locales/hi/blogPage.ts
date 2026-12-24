import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'ब्लॉग',
  pageTitle: `ब्लॉग | ${siteConfig.name}`,
  description: `वीडियो को कैरोसेल में बदलने और Instagram व TikTok पर आगे बढ़ने के लिए क्रिएटर्स की गाइड, ${siteConfig.name} की ओर से।`,
  siteName: `${siteConfig.name} ब्लॉग`,
  category: 'कैटेगरी',
  search: 'पोस्ट खोजें',
  searchPlaceholder: 'खोजें',
  empty: 'अभी कोई पोस्ट नहीं है',
  noMatches: 'आपकी खोज से कोई पोस्ट मेल नहीं खाती। सभी पोस्ट देखने के लिए फ़िल्टर हटाएँ।',
  minRead: '{minutes} मिनट में पढ़ें',
  ctaHeadline: 'ज़्यादा पोस्ट। तेज़ ग्रोथ। कम मेहनत।',
  breadcrumb: 'ब्रेडक्रंब',
  breadcrumbBlog: 'ब्लॉग',
  contents: 'विषय-सूची',
  onThisPage: 'इस पेज पर',
  published: 'पब्लिश: {date}',
  updated: 'अपडेट: {date}',
  tldr: 'संक्षेप में',
  faq: 'आम सवाल',
  related: 'मिलती-जुलती पोस्ट',
  ratio: 'आस्पेक्ट रेशियो',
  ratioLandscape: 'लैंडस्केप',
  ratioSquare: 'स्क्वेयर',
  ratioPortrait: 'पोर्ट्रेट',
  ratioTallest: 'सबसे लंबा',
} as const satisfies Translation<typeof en>
