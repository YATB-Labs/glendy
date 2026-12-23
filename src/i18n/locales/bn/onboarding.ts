import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'স্বাগতম',
  notYou: 'আপনি নন? লগ আউট করুন',
  stepOf: 'ধাপ {step}, মোট {total}',
  saveFailed: 'সেভ করা যায়নি। আবার চেষ্টা করুন।',
  youTitle: `${siteConfig.name}-তে স্বাগতম`,
  yourName: 'আপনার নাম',
  useCaseQuestion: 'আপনি কার জন্য কনটেন্ট বানাচ্ছেন?',
  useCaseCreator: 'নিজের জন্য',
  useCaseCreatorHint: 'আমিই ক্রিয়েটর',
  useCaseManager: 'আমি যে ক্রিয়েটর বা ব্র্যান্ড ম্যানেজ করি তাদের জন্য',
  useCaseManagerHint: 'এজেন্সি বা ম্যানেজার',
  referralQuestion: `${siteConfig.name}-র কথা কীভাবে জানলেন?`,
  referralPlaceholder: 'একটি বেছে নিন',
  referralSearch: 'Google বা অন্য সার্চ ইঞ্জিন',
  referralFriend: 'বন্ধু বা সহকর্মী',
  referralPodcast: 'পডকাস্ট বা নিউজলেটার',
  referralOther: 'অন্য কোথাও',
  referralDetail: 'কোথায়? (ঐচ্ছিক)',
  brandTitle: 'আপনার ব্র্যান্ডের নাম দিন',
  brandManagerSubtitle: 'আপনি ম্যানেজ করেন এমন প্রথম ক্রিয়েটর বা ব্র্যান্ডের নাম দিন।',
  brandSubtitle: `${siteConfig.name} এর জন্যই কনটেন্ট বানাবে।`,
  brandName: 'ব্র্যান্ডের নাম',
  brandMoreLater: 'পরে আরও ব্র্যান্ড যোগ করতে পারবেন।',
  brandTaken: '{name} নামে আপনার একটি ব্র্যান্ড আগে থেকেই আছে।',
  connectTitle: '{brand}-এর অ্যাকাউন্ট কানেক্ট করুন',
  connectSoon: 'অ্যাকাউন্ট কানেক্ট করার সুবিধা শিগগিরই আসছে।',
  connectSkip: 'আপাতত এড়িয়ে যান',
} as const satisfies Translation<typeof en>
