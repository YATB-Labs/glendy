import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'బ్లాగ్',
  pageTitle: `బ్లాగ్ | ${siteConfig.name}`,
  description: `వీడియోలను కరౌసెల్‌లుగా మార్చడం, Instagram, TikTokలో ఎదగడం గురించి క్రియేటర్‌ల కోసం ${siteConfig.name} అందించే గైడ్‌లు.`,
  siteName: `${siteConfig.name} బ్లాగ్`,
  category: 'వర్గం',
  search: 'పోస్ట్‌లను వెతకండి',
  searchPlaceholder: 'వెతకండి',
  empty: 'ఇంకా పోస్ట్‌లు లేవు',
  noMatches: 'మీరు వెతికిన దానికి సరిపోయే పోస్ట్‌లు లేవు. అన్ని పోస్ట్‌లను చూడటానికి ఫిల్టర్‌లను తీసివేయండి.',
  minRead: '{minutes} నిమిషాల్లో చదవవచ్చు',
  ctaHeadline: 'ఎక్కువ పోస్ట్ చేయండి. వేగంగా ఎదగండి. తక్కువ శ్రమించండి.',
  breadcrumb: 'పేజీ మార్గం',
  breadcrumbBlog: 'బ్లాగ్',
  contents: 'విషయ సూచిక',
  onThisPage: 'ఈ పేజీలో',
  published: 'ప్రచురణ: {date}',
  updated: 'అప్‌డేట్: {date}',
  tldr: 'క్లుప్తంగా',
  faq: 'తరచుగా అడిగే ప్రశ్నలు',
  related: 'సంబంధిత పోస్ట్‌లు',
  ratio: 'ఆకార నిష్పత్తి',
  ratioLandscape: 'ల్యాండ్‌స్కేప్',
  ratioSquare: 'స్క్వేర్',
  ratioPortrait: 'పోర్ట్రెయిట్',
  ratioTallest: 'అత్యంత పొడవైనది',
} as const satisfies Translation<typeof en>
