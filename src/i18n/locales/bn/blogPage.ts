import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'ব্লগ',
  pageTitle: `ব্লগ | ${siteConfig.name}`,
  description: `ভিডিওকে ক্যারোসেলে বদলানো এবং Instagram ও TikTok-এ বেড়ে ওঠা নিয়ে ক্রিয়েটরদের জন্য ${siteConfig.name}-র গাইড।`,
  siteName: `${siteConfig.name} ব্লগ`,
  category: 'বিভাগ',
  search: 'পোস্ট খুঁজুন',
  searchPlaceholder: 'খুঁজুন',
  empty: 'এখনও কোনো পোস্ট নেই',
  noMatches: 'আপনার সার্চের সঙ্গে মেলে এমন কোনো পোস্ট নেই। সব পোস্ট দেখতে ফিল্টার মুছে দিন।',
  minRead: '{minutes} মিনিটের পড়া',
  ctaHeadline: 'বেশি পোস্ট করুন। দ্রুত বেড়ে উঠুন। কম খাটুন।',
  breadcrumb: 'ব্রেডক্রাম্ব',
  breadcrumbBlog: 'ব্লগ',
  contents: 'সূচিপত্র',
  onThisPage: 'এই পেজে',
  published: 'প্রকাশিত: {date}',
  updated: 'আপডেট: {date}',
  tldr: 'সংক্ষেপে',
  faq: 'প্রশ্নোত্তর',
  related: 'এ ধরনের আরও পোস্ট',
  ratio: 'অ্যাসপেক্ট রেশিও',
  ratioLandscape: 'ল্যান্ডস্কেপ',
  ratioSquare: 'বর্গাকার',
  ratioPortrait: 'পোর্ট্রেট',
  ratioTallest: 'সবচেয়ে লম্বা',
} as const satisfies Translation<typeof en>
