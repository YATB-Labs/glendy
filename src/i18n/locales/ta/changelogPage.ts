import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `மாற்றப் பதிவு | ${siteConfig.name}`,
  heading: `${siteConfig.name}-இல் புதிதாக என்ன`,
  description: 'ஒவ்வொரு வெளியீடும், ஒரு குறு வீடியோ மற்றும் Thomas வழங்கும் முழு விளக்கத்துடன்.',
  feedTitle: `${siteConfig.name} மாற்றப் பதிவு`,
  crumb: '/ மாற்றப் பதிவு',
  subscribe: 'குழுசேர்',
  filter: 'வகைப்படி வடிகட்டு',
  empty: 'இன்னும் வெளியீடுகள் இல்லை.',
  draft: 'வரைவு',
  categories: 'வகைகள்',
  shippedIn: 'வெளியானது: {prs}',
  videoFormat: 'வீடியோ வடிவம்',
  videoLong: 'நீண்ட வீடியோ · YouTube',
  videoShort: 'குறு வீடியோ · 9:16',
  whatsNew: 'புதியவை',
  unread: 'படிக்காதவை',
  latest: `${siteConfig.name}-இன் சமீபத்திய வெளியீடுகள்`,
  seeAll: 'முழு மாற்றப் பதிவைப் பார்',
} as const satisfies Translation<typeof en>
