import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `చేంజ్‌లాగ్ | ${siteConfig.name}`,
  heading: `${siteConfig.name}లో కొత్తగా ఏముంది`,
  description: 'ప్రతి రిలీజ్, ఒక చిన్న వీడియోతో పాటు Thomas అందించే పూర్తి వివరణతో.',
  feedTitle: `${siteConfig.name} చేంజ్‌లాగ్`,
  crumb: '/ చేంజ్‌లాగ్',
  subscribe: 'సబ్‌స్క్రయిబ్ చేయండి',
  filter: 'వర్గం వారీగా ఫిల్టర్ చేయండి',
  empty: 'ఇంకా రిలీజ్‌లు లేవు.',
  draft: 'డ్రాఫ్ట్',
  categories: 'వర్గాలు',
  shippedIn: 'విడుదలైంది: {prs}',
  videoFormat: 'వీడియో ఫార్మాట్',
  videoLong: 'పూర్తి నిడివి · YouTube',
  videoShort: 'షార్ట్ వీడియో · 9:16',
  whatsNew: 'కొత్తగా ఏముంది',
  unread: 'చదవనివి',
  latest: `${siteConfig.name}లో తాజా రిలీజ్‌లు`,
  seeAll: 'పూర్తి చేంజ్‌లాగ్‌ను చూడండి',
} as const satisfies Translation<typeof en>
