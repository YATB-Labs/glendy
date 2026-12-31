import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `চেঞ্জলগ | ${siteConfig.name}`,
  heading: `${siteConfig.name}-তে নতুন কী`,
  description: 'প্রতিটি রিলিজ, সঙ্গে Thomas-এর একটি ছোট ভিডিও ও বিস্তারিত ওয়াকথ্রু।',
  feedTitle: `${siteConfig.name} চেঞ্জলগ`,
  crumb: '/ চেঞ্জলগ',
  subscribe: 'সাবস্ক্রাইব করুন',
  filter: 'বিভাগ অনুযায়ী ফিল্টার করুন',
  empty: 'এখনও কোনো রিলিজ নেই।',
  draft: 'ড্রাফট',
  categories: 'বিভাগ',
  shippedIn: 'যুক্ত হয়েছে {prs}-এ',
  videoFormat: 'ভিডিওর ধরন',
  videoLong: 'লম্বা ভিডিও · YouTube',
  videoShort: 'ছোট ভিডিও · 9:16',
  whatsNew: 'নতুন কী',
  unread: 'না পড়া',
  latest: `${siteConfig.name}-র সাম্প্রতিক রিলিজ`,
  seeAll: 'পুরো চেঞ্জলগ দেখুন',
} as const satisfies Translation<typeof en>
